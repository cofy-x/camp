package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func workManager(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem) error {
	if e := requireActor(ctx, q, false); e != nil {
		return e
	}
	u, e := q.GetUser(ctx, actorID(ctx))
	if e != nil {
		return problem("unauthenticated", "Sign in to manage a work item.")
	}
	if u.ID != w.OwnerUserID && u.Role != "admin" {
		return problem("forbidden", "Only the work item owner or an administrator can decide it.")
	}
	return nil
}

func (s *Store) CreateWorkItem(ctx context.Context, room string, in orchestration.WorkItemInput, b orchestration.ExecutionBudget) (out orchestration.WorkItem, err error) {
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		old, replay, hash, e := workReceipt(ctx, q, in.RequestID, []any{"create", room, in})
		if e != nil {
			return e
		}
		if replay {
			out = old
			return nil
		}
		if in.ProjectRevision != 0 {
			p, pe := projectSettings(ctx, q, actorID(ctx), room)
			if pe != nil {
				return pe
			}
			if p == nil || !p.Enabled || p.Revision != in.ProjectRevision {
				return problem("revision_conflict", "Project settings changed. Review the current proposal before starting.")
			}
		}
		// Bind the participant access the owner reviewed inside the same
		// transaction that freezes its snapshot. Never substitute a writer.
		if in.ReadOnly {
			if !in.Start || len(in.ParticipantAgentIDs) != 1 || in.GitHubDelivery != nil || in.PolicyID != "" || in.Follow {
				return problem("invalid_work_item", "Choose one read-only Agent without automatic follow-up or delivery.")
			}
			a, err := q.GetAgent(ctx, in.ParticipantAgentIDs[0])
			if err != nil || agentRow(a).Access != "read" {
				return problem("agent_unavailable", "The selected Agent is no longer read-only. Choose another reviewer.")
			}
		}
		out, e = insertWorkItem(ctx, q, room, actorID(ctx), in)
		if e != nil {
			return e
		}
		if e = authorizeGitHubDelivery(ctx, q, &out, in.GitHubDelivery, in.FirstAgentID); e != nil {
			return e
		}
		sourceID := in.SourceEventID
		if in.GitHubEventID != "" {
			sourceID = "github:" + in.GitHubEventID
		}
		if sourceID == "" && in.MessageID == "" && in.Follow && len(in.EvidenceIDs) == 1 {
			sourceID = in.EvidenceIDs[0]
		}
		if e = bindWorkSource(ctx, q, &out, sourceID, in.MessageID, in.Follow); e != nil {
			return e
		}
		if in.Start {
			if _, e = startWorkExecution(ctx, q, &out, orchestration.SessionInput{MaxTurns: in.MaxTurns, ParticipantAgentIDs: in.ParticipantAgentIDs, FirstAgentID: in.FirstAgentID, References: in.References, ThreadRootID: in.ThreadRootID, SourceEventID: in.GitHubEventID}, "", in.RequestID, hash, b); e != nil {
				return e
			}
			if e = saveWorkItem(ctx, q, &out); e != nil {
				return e
			}
		}
		if e = appendWorkDecision(ctx, q, out, orchestration.WorkDecision{Kind: "create", Reason: in.Goal, ActorKind: "user", ActorID: actorID(ctx), EvidenceIDs: in.EvidenceIDs, Budget: &out.Budget, ExpiresAt: out.ExpiresAt}); e != nil {
			return e
		}
		if !in.Start {
			if e = event(ctx, q, "work_item.updated", room, out.ID); e != nil {
				return e
			}
		}
		out, e = workItemDetails(ctx, q, out)
		if e != nil {
			return e
		}
		return saveWorkReceipt(ctx, q, in.RequestID, hash, out)
	})
	return
}

func (s *Store) OperateWorkItem(ctx context.Context, id string, in orchestration.WorkItemOperation, b orchestration.ExecutionBudget) (out orchestration.WorkItem, err error) {
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		old, replay, hash, e := workReceipt(ctx, q, in.RequestID, []any{"decision", id, in.Kind, in})
		if e != nil {
			return e
		}
		if replay {
			out = old
			return nil
		}
		w, e := getWorkItem(ctx, q, id)
		if e != nil {
			return e
		}
		if e = workManager(ctx, q, w); e != nil {
			return e
		}
		// A delivery can require reconciliation without changing the Work revision.
		if in.IsAnswer() || in.Kind == "archive" {
			if e = populateGitHubDelivery(ctx, q, &w); e != nil {
				return e
			}
		}
		change, e := w.PlanOperation(actorID(ctx), in, time.Now())
		if e != nil {
			return e
		}
		if e = applyWorkChange(ctx, q, &change, in, hash, b); e != nil {
			return e
		}
		w = change.Item
		if e = commitWorkDecision(ctx, q, &w, change.Decision, change.TimerDue); e != nil {
			return e
		}
		out, e = workItemDetails(ctx, q, w)
		if e != nil {
			return e
		}
		return saveWorkReceipt(ctx, q, in.RequestID, hash, out)
	})
	return
}

// applyWorkChange resolves live references and persists effects of a validated
// decision. A failed effect rolls back the Work, Task and request receipt.
func applyWorkChange(ctx context.Context, q *sqlgen.Queries, change *orchestration.WorkChange, in orchestration.WorkItemOperation, hash string, b orchestration.ExecutionBudget) error {
	w, d := &change.Item, &change.Decision
	if err := linkWorkEvidence(ctx, q, w, in.EvidenceIDs); err != nil {
		return err
	}
	switch in.Kind {
	case "archive":
		return q.CompactWorkReceipts(ctx, w.ID)
	case "schedule", "pause_schedule", "resume_schedule", "end_schedule":
		return applyScheduleChange(ctx, q, change, in, b)
	case "completion":
		body, err := json.Marshal(struct {
			Mode     string `json:"completionMode"`
			Criteria string `json:"completionCriteria"`
		}{w.CompletionMode, w.CompletionCriteria})
		if err != nil {
			return err
		}
		evidence, err := recordWorkHumanFact(ctx, q, w, "completion_settings", string(body))
		if err != nil {
			return err
		}
		d.EvidenceIDs = append(d.EvidenceIDs, evidence)
	case "follow", "unfollow":
		if in.SourceEventID != "" || in.MessageID != "" {
			return bindWorkSource(ctx, q, w, in.SourceEventID, in.MessageID, true)
		}
		return setWorkConversation(ctx, q, *w, in.SourceID, in.ThreadKey, in.Kind == "follow")
	case "delegate":
		if err := bindWorkDelegation(ctx, q, w, actorID(ctx), in.PolicyID, in.PolicyRevision); err != nil {
			return err
		}
		d.PolicyID, d.PolicyRevision = w.PolicyID, w.DelegationPolicyRevision
		if in.Follow {
			return bindWorkSource(ctx, q, w, in.SourceEventID, in.MessageID, true)
		}
	case "stop":
		stopped, err := stopWorkItem(ctx, q, *w, d.Reason, in.RequestID, hash)
		*w = stopped
		return err
	case "complete":
		confirmation, err := recordWorkHumanFact(ctx, q, w, "confirmation", d.Reason)
		if err != nil {
			return err
		}
		d.EvidenceIDs = append(d.EvidenceIDs, confirmation)
	case "retry_delivery":
		return retryGitHubDelivery(ctx, q, w, in.DeliveryRevision)
	case "repair_delivery":
		return repairGitHubDelivery(ctx, q, w, in.DeliveryRevision, b)
	case "input", "answer", "answer_continue":
		if d.TaskID != "" {
			return addWorkExecutionInput(ctx, q, w, in, hash)
		}
		if err := recordWorkHumanAnswer(ctx, q, w, in.Content, !in.RequiresNewTask()); err != nil {
			return err
		}
	}
	if in.RequiresNewTask() {
		refs, err := workExecutionFiles(ctx, q, *w, in)
		if err != nil {
			return err
		}
		taskID, err := startWorkExecution(ctx, q, w, orchestration.SessionInput{References: refs, ParticipantAgentIDs: in.ParticipantAgentIDs, FirstAgentID: in.FirstAgentID}, in.Comment, in.RequestID, hash, b)
		d.TaskID = taskID
		return err
	}
	return nil
}

// commitWorkDecision applies the same waiting, judgment and completion
// effects to a person and to a validated assessment. Freeze the frontier
// only after the audit row exists, including when completion has to wait.
func commitWorkDecision(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, d orchestration.WorkDecision, due string) error {
	reason := d.Reason
	var outcome orchestration.CompletionOutcome
	switch d.Kind {
	case "schedule", "pause_schedule", "resume_schedule", "end_schedule", "wait", "pause_reminder", "resume_reminder", "next_reminder", "end_reminder":
		if err := scheduleWorkWait(ctx, q, *w, d.EvaluationID, due); err != nil {
			return err
		}
	case "request_judgment":
		if err := q.CancelWorkTimers(ctx, w.ID); err != nil {
			return err
		}
		if err := workNotice(ctx, q, w, "work_item_attention", w.Question); err != nil {
			return err
		}
	case "complete":
		var err error
		outcome, err = completeWorkItem(ctx, q, w, d)
		if err != nil {
			return err
		}
		d = outcome.Decision(d)
	}
	if err := appendWorkDecision(ctx, q, *w, d); err != nil {
		return err
	}
	if outcome == orchestration.CompletionAwaitingReceipts {
		if err := retainWorkCompletion(ctx, q, w, "", reason); err != nil {
			return err
		}
	}
	if d.Kind == "retry_delivery" && w.PendingCompletion != nil {
		if err := advanceWorkCompletionFrontier(ctx, q, w); err != nil {
			return err
		}
	}
	return saveWorkItem(ctx, q, w)
}

func appendWorkDecision(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, d orchestration.WorkDecision) error {
	return appendWorkDecisionForID(ctx, q, w.ID, d)
}

func appendWorkDecisionForID(ctx context.Context, q *sqlgen.Queries, workID string, d orchestration.WorkDecision) error {
	d.ID = newID()
	d.CreatedAt = now()
	if d.EvidenceIDs == nil {
		d.EvidenceIDs = []string{}
	}
	raw, e := json.Marshal(d)
	if e != nil {
		return e
	}
	return q.InsertWorkDecision(ctx, sqlgen.InsertWorkDecisionParams{ID: d.ID, WorkItemID: workID, Value: string(raw)})
}

func workNotice(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, kind, text string) error {
	seq, e := q.NextMessageSequence(ctx, w.RoomID)
	if e != nil {
		return e
	}
	m := Message{ID: newID(), RoomID: w.RoomID, Seq: seq, AuthorKind: "system", AuthorName: "Work item", Content: text, CreatedAt: now(), UpdatedAt: now()}
	if e = insertMessage(ctx, q, m, ""); e != nil {
		return e
	}
	id := newID()
	if e = q.CreateWorkInbox(ctx, sqlgen.CreateWorkInboxParams{ID: id, UserID: w.OwnerUserID, Kind: kind, RoomID: w.RoomID, MessageID: m.ID, WorkItemID: w.ID, CreatedAt: now()}); e != nil {
		return e
	}
	return q.InsertWorkAction(ctx, sqlgen.InsertWorkActionParams{ID: id, WorkItemID: w.ID, Kind: "inbox", Status: "delivered", Body: text, CreatedAt: now()})
}

func stopWorkItem(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, reason, request, hash string) (orchestration.WorkItem, error) {
	if e := q.CancelWorkTimers(ctx, w.ID); e != nil {
		return w, e
	}
	if e := q.DisableWorkWatches(ctx, w.ID); e != nil {
		return w, e
	}
	if e := q.RetireWorkFollowUps(ctx, w.ID); e != nil {
		return w, e
	}
	if e := withdrawGitHubDelivery(ctx, q, w.ID); e != nil {
		return w, e
	}
	hadTask := w.ActiveTaskID != ""
	if e := saveWorkItem(ctx, q, &w); e != nil {
		return w, e
	}
	if hadTask {
		t, e := getTask(ctx, q, w.ActiveTaskID)
		if e != nil {
			return w, e
		}
		// Revocation belongs to the parent matter's current owner/admin. It does
		// not grant that actor cancellation authority over an unrelated Task.
		link, e := q.WorkItemForTask(ctx, t.ID)
		if e != nil {
			return w, e
		}
		if t.WorkItemID != w.ID || link.WorkItemID != w.ID {
			return w, problem("forbidden", "This collaboration does not belong to the stopped matter.")
		}
		if e = workManager(ctx, q, w); e != nil {
			return w, e
		}
		if e = requestTaskCancellation(ctx, q, &t, "Stopped with its parent matter.", reason); e != nil {
			return w, e
		}
		if e = recordTaskAdmission(ctx, q, t, orchestration.TaskCancel, orchestration.RequestRef{Scope: "work-item:" + w.ID, ID: request, Hash: hash}, t.OriginMessageID); e != nil {
			return w, e
		}
	}
	// This bounded eager sweep covers ordinary stops. The dispatch owner repeats
	// the same parent fence for any larger backlog before a POST can be claimed.
	deliveries, e := q.WorkDeliveriesToWithdraw(ctx, w.ID)
	if e != nil {
		return w, e
	}
	for _, row := range deliveries {
		d, e := automationDelivery(row)
		if e != nil {
			return w, e
		}
		if e = withdrawWorkDelivery(ctx, q, d); e != nil {
			return w, e
		}
	}
	w, e = getWorkItem(ctx, q, w.ID)
	if e != nil {
		return w, e
	}
	if !hadTask {
		if e = workNotice(ctx, q, &w, "work_item_finished", reason); e != nil {
			return w, e
		}
	}
	return w, nil
}

func withdrawWorkDelivery(ctx context.Context, q *sqlgen.Queries, d orchestration.Delivery) error {
	d.Status, d.Withdrawn = "withdrawn", true
	d.Reason = "The parent matter was stopped. No further comment is authorized; earlier uncertain delivery evidence is retained."
	return saveAutomationDelivery(ctx, q, d)
}
