package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/rejection"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func automationTasks(ctx context.Context, q *sqlgen.Queries, room, source, thread string, events []orchestration.SourceEvent) ([]orchestration.TaskSummary, string, error) {
	eventIDs, err := json.Marshal(orchestration.Candidate{Events: events}.EvidenceIDs())
	if err != nil {
		return nil, "", err
	}
	// Keep scope selection and routing facts in one snapshot projection. Loading
	// full Room task snapshots here also loaded every unrelated grant/history.
	rows, err := q.AutomationRelatedTaskRouting(ctx, sqlgen.AutomationRelatedTaskRoutingParams{RoomID: room, SourceID: source, ThreadKey: thread, EventIds: string(eventIDs)})
	if err != nil {
		return nil, "", err
	}
	tasks := []orchestration.TaskSummary{}
	type routingFact struct {
		ID                   string
		Goal                 string
		Status               string
		ReceivesInputs       bool
		SubscriptionID       string
		SubscriptionRevision int64
		SubscriptionEnabled  bool
		ReceivedEventIDs     []string
	}
	facts := []routingFact{}
	for _, row := range rows {
		if row.MissingPolicy != 0 {
			return nil, "", sql.ErrNoRows
		}
		received := []string{}
		if err = json.Unmarshal([]byte(row.ReceivedEventIds), &received); err != nil {
			return nil, "", err
		}
		fact := routingFact{ID: row.ID, Goal: row.Goal, Status: row.Status, ReceivesInputs: row.ReceivesInputs != 0, SubscriptionID: row.SubscriptionID, SubscriptionRevision: row.SubscriptionRevision, SubscriptionEnabled: row.SubscriptionEnabled != 0, ReceivedEventIDs: received}
		tasks = append(tasks, orchestration.TaskSummary{ID: row.ID, Goal: row.Goal, Status: row.Status, Revision: row.Revision, ReceivesInputs: fact.ReceivesInputs, ReceivedEventIDs: received})
		facts = append(facts, fact)
	}
	raw, err := json.Marshal(facts)
	return tasks, remoteHash(raw), err
}
func automationDay() string { return time.Now().UTC().Format("2006-01-02") }

func automationUsage(ctx context.Context, q *sqlgen.Queries, policyID, day string) (sqlgen.AutomationUsage, error) {
	if err := q.EnsureAutomationUsage(ctx, sqlgen.EnsureAutomationUsageParams{PolicyID: policyID, Day: day}); err != nil {
		return sqlgen.AutomationUsage{}, err
	}
	return q.GetAutomationUsage(ctx, sqlgen.GetAutomationUsageParams{PolicyID: policyID, Day: day})
}

func rejectIntake(ctx context.Context, q *sqlgen.Queries, p orchestration.Policy, events []orchestration.SourceEvent, reason string) error {
	for _, v := range events {
		if v.WorkItemID == "" && reason != "policy_not_applicable" {
			// A blocked source may never reach a model. Associate the original
			// with its owner's decision without manufacturing an assessment.
			c := orchestration.Candidate{Policy: p, Events: []orchestration.SourceEvent{v}}
			items, err := q.WorkItemForEvent(ctx, v.ID)
			if err != nil {
				return err
			}
			if len(items) == 1 {
				c.WorkItems = []orchestration.WorkItemSummary{{ID: items[0].ID}}
			}
			if err := recordAssessmentAttention(ctx, q, c, orchestration.AssessmentPlan{Reason: reason}); err != nil {
				return err
			}
			v.PolicyRevision = p.Revision
		} else if err := recordWorkIntakeAttention(ctx, q, v, reason); err != nil {
			return err
		}
		v.Status, v.Reason = "needs_attention", reason
		if reason == "policy_not_applicable" {
			v.Status = "context"
		}
		if err := updateAutomationEvent(ctx, q, v); err != nil {
			return err
		}
	}
	return nil
}

// Resolve the head's policy once. Authenticated Work facts in its batch must
// independently point to the same current delegation.
func automationBatch(ctx context.Context, q *sqlgen.Queries, head orchestration.SourceEvent, p orchestration.Policy) ([]orchestration.SourceEvent, error) {
	batch, err := q.AutomationThreadBatch(ctx, sqlgen.AutomationThreadBatchParams{RoomID: head.RoomID, SourceID: head.SourceID, ThreadKey: head.ThreadKey})
	if err != nil {
		return nil, err
	}
	events := make([]orchestration.SourceEvent, 0, len(batch))
	for _, row := range batch {
		v, err := automationEvent(row)
		if err != nil {
			return nil, err
		}
		if !p.AdmitsAssessment(v) {
			continue
		}
		if v.WorkItemID != "" && v.ID != head.ID {
			policy, err := workEventPolicy(ctx, q, v)
			if errors.Is(err, sql.ErrNoRows) {
				continue
			}
			if err != nil {
				return nil, err
			}
			if policy.ID != p.ID {
				continue
			}
		}
		events = append(events, v)
	}
	return events, nil
}

// Claim reserves the charge and records the frozen candidate before a provider
// call. Different sources and threads in a Room can refer to the same matter.
func (s *Store) ClaimAutomationEvaluation(ctx context.Context, modelRevision string, b orchestration.ExecutionBudget) (out *orchestration.Candidate, err error) {
	ready, err := s.queries().ClaimableAutomationEventIDs(ctx, 1)
	if err != nil || len(ready) == 0 {
		return nil, err
	}
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		ids, err := q.ClaimableAutomationEventIDs(ctx, 100)
		if err != nil {
			return err
		}
		for _, id := range ids {
			var recorded bool
			out, recorded, err = claimAutomationBatch(ctx, q, id, modelRevision, b)
			if err != nil || recorded {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// A transaction records at most one assessment. A bounded, unavailable audit
// consumes that transaction without returning a candidate to the provider.
func claimAutomationBatch(ctx context.Context, q *sqlgen.Queries, id, modelRevision string, b orchestration.ExecutionBudget) (candidate *orchestration.Candidate, recorded bool, err error) {
	row, err := q.GetAutomationEvent(ctx, id)
	if err != nil {
		return nil, false, err
	}
	// A previously retired batch in this transaction may include this row.
	if row.Status != "pending" {
		return nil, false, nil
	}
	head, err := automationEvent(row)
	if err != nil {
		return nil, false, err
	}
	current, err := workEventPolicy(ctx, q, head)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, false, err
	}
	var p orchestration.Policy
	if err == nil {
		p, err = automationPolicy(current)
		if err != nil {
			return nil, false, err
		}
	}
	if !p.AdmitsAssessment(head) {
		return nil, false, rejectIntake(ctx, q, p, []orchestration.SourceEvent{head}, "policy_not_applicable")
	}
	if err = automationAuthority(ctx, q, p); err != nil {
		return nil, false, rejectIntake(ctx, q, p, []orchestration.SourceEvent{head}, "authorization_unavailable")
	}
	usage, err := automationUsage(ctx, q, p.ID, automationDay())
	if err != nil {
		return nil, false, err
	}
	if usage.Evaluations >= int64(p.DailyEvaluations) {
		return nil, false, rejectIntake(ctx, q, p, []orchestration.SourceEvent{head}, "daily_evaluation_limit")
	}
	c := orchestration.Candidate{ID: newID(), Policy: p, ModelRevision: modelRevision, Budget: b}
	c.Events, err = automationBatch(ctx, q, head, p)
	if err != nil {
		return nil, false, err
	}
	if len(c.Events) == 0 {
		return nil, false, nil
	}
	c.Tasks, c.TaskFrontier, err = automationTasks(ctx, q, p.RoomID, p.SourceID, head.ThreadKey, c.Events)
	if err != nil {
		return nil, false, err
	}
	c.WorkItems, err = candidateWorkItems(ctx, q, c.Events)
	relatedLimit := err != nil
	if relatedLimit {
		var known *rejection.Error
		if !errors.As(err, &known) || known.Code != "invalid_work_item" {
			return nil, false, err
		}
	}
	c.Memories, err = SnapshotMemories(ctx, q, p.RoomID, "", 5)
	if err != nil {
		return nil, false, err
	}
	c.EventFrontier, err = q.AutomationFrontier(ctx, p.RoomID)
	if err != nil {
		return nil, false, err
	}
	if !relatedLimit {
		if err = chargeWorkEvaluation(ctx, q, &c); err != nil {
			var known *rejection.Error
			if !errors.As(err, &known) || known.Code != "work_budget_exhausted" {
				return nil, false, err
			}
			return nil, false, rejectIntake(ctx, q, p, c.Events, known.Code)
		}
	}

	envelope, err := orchestration.FreezeAssessment(c, relatedLimit)
	if err != nil {
		return nil, false, err
	}
	if len(envelope.JSON) > 0 {
		if err = q.InsertAutomationEvaluation(ctx, sqlgen.InsertAutomationEvaluationParams{ID: c.ID, SourceID: head.SourceID, ThreadKey: head.ThreadKey, Candidate: string(envelope.JSON), CreatedAt: now()}); err != nil {
			return nil, false, err
		}
	} else {
		// No audit record can be created if even its references exceed the bound.
		c.ID = ""
	}
	if envelope.BlockedReason != "" {
		return nil, c.ID != "", recordBlockedAssessment(ctx, q, c, envelope)
	}
	if err = q.ChargeAutomationEvaluation(ctx, sqlgen.ChargeAutomationEvaluationParams{PolicyID: p.ID, Day: usage.Day}); err != nil {
		return nil, false, err
	}
	for _, v := range c.Events {
		v.Status, v.EvaluationID, v.PolicyRevision = "evaluating", c.ID, p.Revision
		if err = updateAutomationEvent(ctx, q, v); err != nil {
			return nil, false, err
		}
	}
	return &c, true, nil
}

func recordBlockedAssessment(ctx context.Context, q *sqlgen.Queries, c orchestration.Candidate, envelope orchestration.AssessmentEnvelope) error {
	for _, v := range c.Events {
		v.Status, v.Reason = "needs_attention", envelope.BlockedReason
		if c.ID != "" {
			v.EvaluationID, v.PolicyRevision = c.ID, c.Policy.Revision
		}
		if err := updateAutomationEvent(ctx, q, v); err != nil {
			return err
		}
	}
	// Partial context must not change the state of any related matter.
	c.WorkItems = nil
	plan := orchestration.AssessmentPlan{Proposal: envelope.Unavailable}.Rejected(envelope.BlockedReason)
	if err := recordAssessmentAttention(ctx, q, c, plan); err != nil {
		return err
	}
	if c.ID == "" {
		return nil
	}
	return finishAssessment(ctx, q, c, "needs_attention", envelope.Unavailable)
}

// Read every live fact in the same transaction that applies the assessment.
// The check includes independently decided external observations.
func assessmentFacts(ctx context.Context, q *sqlgen.Queries, c orchestration.Candidate) (orchestration.AssessmentFacts, error) {
	var facts orchestration.AssessmentFacts
	row, err := q.GetAutomationPolicyID(ctx, c.Policy.ID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return facts, err
	}
	if err == nil {
		facts.Policy, err = automationPolicy(row)
		if err != nil {
			return facts, err
		}
		facts.Authorized = facts.Policy.Enabled && automationAuthority(ctx, q, facts.Policy) == nil
	}
	_, facts.TaskFrontier, err = automationTasks(ctx, q, c.Policy.RoomID, c.Policy.SourceID, c.Events[0].ThreadKey, c.Events)
	if err != nil {
		return facts, err
	}
	facts.WorkChanged, err = workCandidateStale(ctx, q, c)
	if err != nil {
		return facts, err
	}
	facts.Events = make(map[string]orchestration.EventClaim, len(c.Events))
	for _, v := range c.Events {
		current, err := q.GetAutomationEvent(ctx, v.ID)
		if err != nil {
			return facts, err
		}
		claim := orchestration.EventClaim{Status: current.Status, Reason: current.Reason, EvaluationID: current.EvaluationID}
		if v.ExternalEventID != "" {
			g, err := githubEvent(ctx, q, v.ExternalEventID)
			if err != nil {
				return facts, err
			}
			claim.ExternalStatus = g.Status
		}
		facts.Events[v.ID] = claim
	}
	return facts, nil
}

func (s *Store) CompleteAutomationEvaluation(ctx context.Context, id string, a orchestration.Assessment) error {
	return s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		row, err := q.GetAutomationEvaluation(ctx, id)
		if err != nil {
			return err
		}
		if row.Status != "running" {
			return nil
		}
		var c orchestration.Candidate
		if err = json.Unmarshal([]byte(row.Candidate), &c); err != nil {
			return err
		}
		if c.ID != id || len(c.Events) == 0 || c.ContextLimited {
			return problem("invalid_source", "The frozen assessment does not match a complete candidate.")
		}
		facts, err := assessmentFacts(ctx, q, c)
		if err != nil {
			return err
		}
		day := automationDay()
		if a.Outcome == "execute" && facts.CurrentPolicy(c) && facts.Policy.Mode == "auto" {
			usage, err := automationUsage(ctx, q, c.Policy.ID, day)
			if err != nil {
				return err
			}
			facts.TasksToday = usage.Tasks
		}
		plan := orchestration.PlanAssessment(c, a, facts)
		result, taskID := plan.Proposal, ""
		if plan.Action != "" {
			result, taskID, err = applyAutomationWorkDecision(ctx, tx, c, plan)
			if err != nil {
				var known *rejection.Error
				if !errors.As(err, &known) {
					return err
				}
				plan = plan.Rejected(known.Code)
			}
		}
		if plan.Action == orchestration.ExecuteWork {
			if err = recordAutomatedTask(ctx, q, c, taskID, day, result.Reason); err != nil {
				return err
			}
		}
		if plan.Status == "needs_attention" {
			if err = recordAssessmentAttention(ctx, q, c, plan); err != nil {
				return err
			}
		}
		for _, v := range c.Events {
			// A manual decision or replaced timer retains its own final status.
			current, err := q.GetAutomationEvent(ctx, v.ID)
			if err != nil {
				return err
			}
			if current.Status != "evaluating" || current.EvaluationID != id {
				continue
			}
			v.Status, v.Reason, v.TaskID = plan.Status, plan.Reason, taskID
			v.EvaluationID, v.PolicyRevision = id, c.Policy.Revision
			if err = updateAutomationEvent(ctx, q, v); err != nil {
				return err
			}
		}
		return finishAssessment(ctx, q, c, plan.Status, result)
	})
}

// The task, daily charge and external observation decisions commit together.
func recordAutomatedTask(ctx context.Context, q *sqlgen.Queries, c orchestration.Candidate, taskID, day, reason string) error {
	p := c.Policy
	if err := q.ChargeAutomationTask(ctx, sqlgen.ChargeAutomationTaskParams{PolicyID: p.ID, Day: day}); err != nil {
		return err
	}
	for _, v := range c.Events {
		if v.ExternalEventID == "" {
			continue
		}
		if err := q.DecideGitHubEvent(ctx, sqlgen.DecideGitHubEventParams{
			EventID: v.ExternalEventID, Outcome: "accepted", ActorID: p.OwnerUserID,
			TaskID: sql.NullString{String: taskID, Valid: true}, Reason: "Automation policy " + p.ID + ": " + reason, CreatedAt: now(),
		}); err != nil {
			return err
		}
		if err := event(ctx, q, "github.event.decided", p.RoomID, v.ExternalEventID); err != nil {
			return err
		}
	}
	return nil
}

func finishAssessment(ctx context.Context, q *sqlgen.Queries, c orchestration.Candidate, status string, a orchestration.Assessment) error {
	raw, err := json.Marshal(a)
	if err != nil {
		return err
	}
	if err = q.FinishAutomationEvaluation(ctx, sqlgen.FinishAutomationEvaluationParams{ID: c.ID, Status: status, Assessment: string(raw)}); err != nil {
		return err
	}
	return event(ctx, q, "automation.evaluation.updated", c.Policy.RoomID, c.ID)
}

func (s *Store) RecoverAutomationWork(ctx context.Context) error {
	rows, e := s.queries().RunningAutomationEvaluations(ctx)
	if e != nil {
		return e
	}
	for _, r := range rows {
		if e = s.CompleteAutomationEvaluation(ctx, r.ID, orchestration.Assessment{Outcome: "unavailable", Reason: "The Server stopped before the assessment outcome was committed. The provider request was not retried."}); e != nil {
			return e
		}
	}
	return s.queries().RecoverAutomationDeliveries(ctx)
}
