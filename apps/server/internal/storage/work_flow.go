package storage

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func bindWorkDelegation(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, actor, policyID string, revision int64) error {
	var p orchestration.Policy
	if policyID != "" {
		row, err := q.GetAutomationPolicyID(ctx, policyID)
		if err != nil {
			return missing(err, "The automation policy")
		}
		p, err = automationPolicy(row)
		if err != nil {
			return err
		}
	}
	frontier, err := q.AutomationFrontier(ctx, w.RoomID)
	if err != nil {
		return err
	}
	if err = w.BindDelegation(actor, p, revision, frontier); err != nil {
		return err
	}
	if p.ID != "" {
		return automationAuthority(ctx, q, p)
	}
	return nil
}

func recordWorkHumanFact(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, kind, text string) (string, error) {
	user, e := q.GetUser(ctx, actorID(ctx))
	if e != nil || !user.Enabled {
		return "", problem("unauthenticated", "An enabled member is required.")
	}
	ev := orchestration.SourceEvent{ID: "work-intent:" + newID(), RoomID: w.RoomID, SourceID: "workitem", ThreadKey: "workitem:" + w.ID, WorkItemID: w.ID, Kind: "workitem." + kind, ActorKind: "user", ActorID: user.ID, ActorLogin: user.Name, Content: text, OccurredAt: now(), Status: "context"}
	return ev.ID, insertWorkFact(ctx, q, w, ev)
}

func recordWorkHumanAnswer(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, answer string, assess bool) error {
	ev := orchestration.SourceEvent{ID: "work-answer:" + newID(), RoomID: w.RoomID, SourceID: "workitem", ThreadKey: "workitem:" + w.ID, WorkItemID: w.ID, Kind: "workitem.answer", ActorKind: "user", ActorID: actorID(ctx), Content: answer, OccurredAt: now(), Status: "context"}
	if assess && w.PolicyID != "" {
		policy, e := q.GetAutomationPolicyID(ctx, w.PolicyID)
		if e != nil {
			return e
		}
		if policy.Enabled != 0 && policy.Mode == "auto" {
			ev.Status = "pending"
		}
	}
	if e := insertWorkFact(ctx, q, w, ev); e != nil {
		return e
	}
	// This immutable relation proves that the authenticated judgment created the
	// fact. The outer decision separately records the human state transition.
	return appendWorkDecision(ctx, q, *w, orchestration.WorkDecision{Kind: "evidence", Reason: "A member supplied a judgment for the matter.", ActorKind: "user", ActorID: actorID(ctx), EvidenceIDs: []string{ev.ID}})
}

func workSummary(w orchestration.WorkItem) orchestration.WorkItemSummary {
	return orchestration.WorkItemSummary{QuestionKind: w.QuestionKind, CompletionMode: w.CompletionMode, DueAt: w.DueAt, ExpiresAt: w.ExpiresAt, ID: w.ID, Goal: w.Goal, CompletionCriteria: w.CompletionCriteria, Status: w.Status, Revision: w.Revision, ActiveTaskID: w.ActiveTaskID, WaitCondition: w.WaitCondition, Question: w.Question, Budget: w.Budget, Usage: w.Usage}
}

func candidateWorkItems(ctx context.Context, q *sqlgen.Queries, events []orchestration.SourceEvent) ([]orchestration.WorkItemSummary, error) {
	out := []orchestration.WorkItemSummary{}
	seen := map[string]bool{}
	for _, ev := range events {
		rows, e := q.WorkItemForEvent(ctx, ev.ID)
		if e != nil {
			return nil, e
		}
		for _, row := range rows {
			if seen[row.ID] {
				continue
			}
			seen[row.ID] = true
			w, e := workItemRow(row)
			if e != nil {
				return nil, e
			}
			summary, err := candidateWorkSummary(ctx, q, w)
			if err != nil {
				return nil, err
			}
			out = append(out, summary)
			if len(out) > 20 {
				return out, problem("invalid_work_item", "Too many related matters for a bounded decision.")
			}
		}
	}
	return out, nil
}

func workEventPolicy(ctx context.Context, q *sqlgen.Queries, ev orchestration.SourceEvent) (sqlgen.AutomationPolicy, error) {
	if ev.WorkItemID == "" {
		return q.GetAutomationPolicy(ctx, sqlgen.GetAutomationPolicyParams{RoomID: ev.RoomID, SourceID: ev.SourceID})
	}
	n, e := q.WorkInternalEvent(ctx, ev.ID)
	if e != nil {
		return sqlgen.AutomationPolicy{}, e
	}
	if n != 1 {
		return sqlgen.AutomationPolicy{}, sql.ErrNoRows
	}
	if ev.Kind == "workitem.evidence" {
		original, e := q.GetAutomationEvent(ctx, ev.CausationID)
		if e != nil {
			return sqlgen.AutomationPolicy{}, e
		}
		if _, e = automationSourceKind(ctx, q, ev.RoomID, original.SourceID, true); e != nil {
			return sqlgen.AutomationPolicy{}, sql.ErrNoRows
		}
	}
	w, e := getWorkItem(ctx, q, ev.WorkItemID)
	if e != nil {
		return sqlgen.AutomationPolicy{}, e
	}
	if !w.CanAssess(time.Now()) || ev.Seq <= w.DelegationStartAfter || w.PolicyID == "" {
		return sqlgen.AutomationPolicy{}, sql.ErrNoRows
	}
	return q.GetAutomationPolicyID(ctx, w.PolicyID)
}

const replacedWorkFollowUp = "follow_up_replaced"

// Replacing a wait also retires earlier timer facts that have already fired
// but have not produced a decision. Their documents and assessment links stay
// available for audit. A decision based on the current timer can schedule its
// own next wait without retiring the assessment that scheduled it.
func scheduleWorkWait(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, currentEvaluationID, due string) error {
	if err := q.CancelWorkTimers(ctx, w.ID); err != nil {
		return err
	}
	retired, err := q.RetireWorkTimerFollowUps(ctx, sqlgen.RetireWorkTimerFollowUpsParams{
		RoomID: w.RoomID, ThreadKey: "workitem:" + w.ID, CurrentEvaluationID: currentEvaluationID, Reason: replacedWorkFollowUp,
	})
	if err != nil {
		return err
	}
	for _, id := range retired {
		if err := event(ctx, q, "automation.event.updated", w.RoomID, id); err != nil {
			return err
		}
	}
	if due != "" {
		return q.InsertWorkTimer(ctx, sqlgen.InsertWorkTimerParams{ID: newID(), WorkItemID: w.ID, DueAt: due, Condition: w.WaitCondition, CreatedAt: now()})
	}
	return nil
}

// Timer expiry commits a unique firing fact and receipt in the same transaction.
// Restart can rescan safely; changing the wait cancels its prior timer first.
func (s *Store) FireWorkItemTimers(ctx context.Context, b orchestration.ExecutionBudget) error {
	return s.fireWorkItemTimersAt(ctx, b, time.Now().UTC())
}

// Roll back a stale or deferred candidate without waking workspace readers.
var errWorkTimerDeferred = errors.New("work timer is no longer ready")

func (s *Store) fireWorkItemTimersAt(ctx context.Context, b orchestration.ExecutionBudget, observed time.Time) error {
	if err := s.observeSpace(ctx); err != nil {
		return err
	}
	// The read-only scan is bounded. Each candidate gets one attempt per scan,
	// so a failed receipt cannot repeatedly roll back unrelated admissions.
	at := observed.UTC().Format(time.RFC3339Nano)
	due, err := s.queries().DueWorkTimers(ctx, at)
	if err != nil {
		return err
	}
	expired, err := s.queries().ExpiredWorkItems(ctx, at)
	if err != nil {
		return err
	}
	var failures []error
	process := func(fn func(*sql.Tx) error) error {
		err := s.transaction(ctx, fn)
		if err == nil || errors.Is(err, errWorkTimerDeferred) {
			return nil
		}
		// Writer acquisition already has a bounded retry. Do not repeat that
		// wait for every candidate while another process holds the database.
		if ctx.Err() != nil || sqliteBusy(err) {
			return err
		}
		failures = append(failures, err)
		return nil
	}
	for _, candidate := range expired {
		if err = process(func(tx *sql.Tx) error {
			return expireWorkItem(ctx, sqlgen.New(tx), candidate, observed)
		}); err != nil {
			return err
		}
	}
	for _, candidate := range due {
		if err = process(func(tx *sql.Tx) error {
			return s.fireWorkItemTimer(ctx, tx, candidate, b, observed)
		}); err != nil {
			return err
		}
	}
	return errors.Join(failures...)
}

func (s *Store) fireWorkItemTimer(ctx context.Context, tx *sql.Tx, candidate sqlgen.WorkItemTimer, b orchestration.ExecutionBudget, observed time.Time) error {
	q := sqlgen.New(tx)
	// Expiry, a competing scan or a user edit can replace a timer even when
	// the replacement is due at exactly the same instant.
	timer, err := q.PendingWorkTimer(ctx, candidate.WorkItemID)
	if errors.Is(err, sql.ErrNoRows) {
		return errWorkTimerDeferred
	}
	if err != nil {
		return err
	}
	if timer.ID != candidate.ID || timer.DueAt != candidate.DueAt {
		return errWorkTimerDeferred
	}
	w, err := getWorkItem(ctx, q, timer.WorkItemID)
	if err != nil {
		return err
	}
	// Only the deadline receipt can retire an expired wait. Its transaction
	// may have failed or the item may be beyond this scan's deadline limit.
	if w.Expired(observed) {
		return errWorkTimerDeferred
	}
	if w.Schedule != nil {
		// Earlier admissions in the same batch may have crossed the floor.
		if s.serverHeld() {
			return errWorkTimerDeferred
		}
		return fireScheduledWork(ctx, tx, q, w, timer, b, observed)
	}
	status, due := w.FireFollowUp(observed)
	if !due {
		return q.CancelWorkTimers(ctx, w.ID)
	}
	ev := orchestration.SourceEvent{ID: "timer:" + timer.ID, RoomID: w.RoomID, SourceID: "timer", ThreadKey: "workitem:" + w.ID, WorkItemID: w.ID, CausationID: timer.ID, Kind: "timer.fired", ActorKind: "system", ActorID: "timer", Content: "Follow-up is due. Waiting condition: " + timer.Condition, OccurredAt: now(), Status: status}
	if err = insertWorkFact(ctx, q, &w, ev); err != nil {
		return err
	}
	if err = q.FireWorkTimer(ctx, sqlgen.FireWorkTimerParams{ID: timer.ID, EventID: ev.ID}); err != nil {
		return err
	}
	if status == "context" {
		if err = workNotice(ctx, q, &w, "work_item_attention", ev.Content); err != nil {
			return err
		}
	}
	return saveWorkItem(ctx, q, &w)
}

func chargeWorkEvaluation(ctx context.Context, q *sqlgen.Queries, c *orchestration.Candidate) error {
	items := make([]orchestration.WorkItem, 0, len(c.WorkItems))
	for _, summary := range c.WorkItems {
		if !c.TargetsWork(summary.ID) {
			continue
		}
		w, e := getWorkItem(ctx, q, summary.ID)
		if e != nil {
			return e
		}
		if err := w.ChargeAssessment(time.Now()); err != nil {
			return err
		}
		items = append(items, w)
	}
	for _, w := range items {
		if e := saveWorkItem(ctx, q, &w); e != nil {
			return e
		}
		for i := range c.WorkItems {
			if c.WorkItems[i].ID == w.ID {
				summary, err := candidateWorkSummary(ctx, q, w)
				if err != nil {
					return err
				}
				c.WorkItems[i] = summary
			}
		}
	}
	return nil
}

func workCandidateStale(ctx context.Context, q *sqlgen.Queries, c orchestration.Candidate) (bool, error) {
	for _, ev := range c.Events {
		if ev.WorkItemID == "" {
			continue
		}
		row, e := workEventPolicy(ctx, q, ev)
		if errors.Is(e, sql.ErrNoRows) {
			return true, nil
		}
		if e != nil {
			return true, e
		}
		if row.ID != c.Policy.ID {
			return true, nil
		}
	}
	for _, summary := range c.WorkItems {
		w, e := getWorkItem(ctx, q, summary.ID)
		if e != nil {
			return true, e
		}
		frontier, e := workAssessmentFrontier(ctx, q, w)
		if e != nil {
			return true, e
		}
		if frontier != summary.Frontier || w.Terminal() || w.Expired(time.Now()) {
			return true, nil
		}
	}
	return false, nil
}

// Intake failures for a targeted follow-up must leave the matter actionable even
// when no provider request can be authorized. Human judgment itself has no model
// or external-action charge.
func recordWorkIntakeAttention(ctx context.Context, q *sqlgen.Queries, ev orchestration.SourceEvent, reason string) error {
	if ev.WorkItemID == "" {
		return nil
	}
	w, e := getWorkItem(ctx, q, ev.WorkItemID)
	if e != nil {
		return e
	}
	if w.Terminal() || w.ActiveTaskID != "" || w.Status == "waiting_for_person" || w.Status == "needs_attention" {
		return nil
	}
	limit := ""
	if reason == "work_budget_exhausted" {
		limit = orchestration.RecoveryEvaluations
	}
	if e = markWorkFailure(ctx, q, &w, reason, limit); e != nil {
		return e
	}
	if e = q.CancelWorkTimers(ctx, w.ID); e != nil {
		return e
	}
	if e = appendWorkDecision(ctx, q, w, orchestration.WorkDecision{Kind: "request_judgment", Reason: reason, ActorKind: "system", ActorID: "intake", EvidenceIDs: []string{ev.ID}}); e != nil {
		return e
	}
	if e = workNotice(ctx, q, &w, "work_item_attention", w.WorkRecovery.Message); e != nil {
		return e
	}
	return saveWorkItem(ctx, q, &w)
}

func workPolicyForItem(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem) (orchestration.Policy, error) {
	row, e := q.GetAutomationPolicyID(ctx, w.PolicyID)
	if e != nil {
		return orchestration.Policy{}, e
	}
	return automationPolicy(row)
}
