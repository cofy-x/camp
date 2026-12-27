package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

type workItemRecord struct {
	*orchestration.WorkItemState
	RecoveryLimit               string `json:"recoveryLimit,omitempty"`
	ObservedAuthorizationExpiry string `json:"observedAuthorizationExpiry,omitempty"`
}

func workItemRow(row sqlgen.WorkItem) (w orchestration.WorkItem, err error) {
	record := workItemRecord{WorkItemState: &w.WorkItemState}
	err = json.Unmarshal([]byte(row.Value), &record)
	w.RecoveryLimit = record.RecoveryLimit
	w.ObservedAuthorizationExpiry = record.ObservedAuthorizationExpiry
	w.ID, w.Seq, w.RoomID, w.OwnerUserID, w.PolicyID = row.ID, row.Seq, row.RoomID, row.OwnerUserID, row.PolicyID
	w.Status, w.Revision, w.CreatedAt, w.UpdatedAt = row.Status, row.Revision, row.CreatedAt, row.UpdatedAt
	if w.StopRequested && row.Status == "running" {
		w.Status = "stopping"
	}
	return
}

func getWorkItem(ctx context.Context, q *sqlgen.Queries, id string) (orchestration.WorkItem, error) {
	r, err := q.GetWorkItem(ctx, id)
	if err != nil {
		return orchestration.WorkItem{}, missing(err, "The work item")
	}
	return workItemRow(r)
}

func workItemSnapshot(w orchestration.WorkItem) ([]byte, error) {
	return json.Marshal(workItemRecord{WorkItemState: &w.WorkItemState, RecoveryLimit: w.RecoveryLimit, ObservedAuthorizationExpiry: w.ObservedAuthorizationExpiry})
}

func saveWorkItem(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem) error {
	w.UpdatedAt = now()
	raw, err := workItemSnapshot(*w)
	if err != nil {
		return err
	}
	storedStatus := w.Status
	if storedStatus == "stopping" {
		storedStatus = "running"
	}
	n, err := q.SaveWorkItem(ctx, sqlgen.SaveWorkItemParams{ID: w.ID, Revision: w.Revision, PolicyID: w.PolicyID, Status: storedStatus, Value: string(raw), UpdatedAt: w.UpdatedAt})
	if err != nil {
		return err
	}
	if n != 1 {
		return problem("revision_conflict", "The work item changed. Reload it before deciding.")
	}
	w.Revision++
	return event(ctx, q, "work_item.updated", w.RoomID, w.ID)
}

func insertWorkItem(ctx context.Context, q *sqlgen.Queries, room, owner string, in orchestration.WorkItemInput) (w orchestration.WorkItem, err error) {
	w, err = orchestration.NewWorkItem(newID(), room, owner, in, time.Now())
	if err != nil {
		return w, err
	}
	if _, err = q.GetRoom(ctx, room); err != nil {
		return w, missing(err, "The Room")
	}
	if in.RelatedWorkID != "" {
		source, err := getWorkItem(ctx, q, in.RelatedWorkID)
		if err != nil || source.RoomID != room {
			return w, problem("invalid_reference", "Choose related work from the same Room.")
		}
		// A navigation link confers no authority, subscriptions or inputs.
		w.RelatedWorkID = source.ID
	}
	if in.PolicyID != "" || in.PolicyRevision != 0 {
		if err := bindWorkDelegation(ctx, q, &w, owner, in.PolicyID, in.PolicyRevision); err != nil {
			return w, err
		}
	}
	raw, err := workItemSnapshot(w)
	if err != nil {
		return
	}
	w.Seq, err = q.InsertWorkItem(ctx, sqlgen.InsertWorkItemParams{ID: w.ID, RoomID: room, OwnerUserID: owner, PolicyID: in.PolicyID, Status: w.Status, Value: string(raw), CreatedAt: w.CreatedAt, UpdatedAt: w.UpdatedAt})
	if err != nil {
		return
	}
	err = linkWorkEvidence(ctx, q, &w, in.EvidenceIDs)
	return
}

func workItemDetails(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem) (orchestration.WorkItem, error) {
	w.Evidence, w.Decisions, w.Tasks, w.Timers, w.Actions, w.Watches = []orchestration.WorkEvidence{}, []orchestration.WorkDecision{}, []orchestration.WorkTask{}, []orchestration.WorkTimer{}, []orchestration.WorkAction{}, []orchestration.WorkWatch{}
	evidence, err := q.WorkEvidence(ctx, w.ID)
	if err != nil {
		return w, err
	}
	w.HistoryLimited = len(evidence) > 20
	for i, e := range evidence {
		if i == 20 {
			break
		}
		w.Evidence = append(w.Evidence, orchestration.WorkEvidence{EventID: e.EventID, Kind: e.Kind, CreatedAt: e.CreatedAt})
	}
	decisions, err := q.WorkDecisions(ctx, sqlgen.WorkDecisionsParams{WorkItemID: w.ID, Seq: 0, Limit: 21})
	if err != nil {
		return w, err
	}
	w.HistoryLimited = w.HistoryLimited || len(decisions) > 20
	for i, r := range decisions {
		if i == 20 {
			break
		}
		var d orchestration.WorkDecision
		if err = json.Unmarshal([]byte(r.Value), &d); err != nil {
			return w, err
		}
		d.Seq = r.Seq
		w.Decisions = append(w.Decisions, d)
	}
	tasks, err := q.WorkTasks(ctx, w.ID)
	if err != nil {
		return w, err
	}
	w.HistoryLimited = w.HistoryLimited || len(tasks) > 20
	for i, t := range tasks {
		if i == 20 {
			break
		}
		w.Tasks = append(w.Tasks, orchestration.WorkTask{ID: t.TaskID, Status: t.Status, Summary: t.Summary, CreatedAt: t.CreatedAt})
	}
	timers, err := q.WorkTimers(ctx, w.ID)
	if err != nil {
		return w, err
	}
	w.HistoryLimited = w.HistoryLimited || len(timers) > 20
	for i, t := range timers {
		if i == 20 {
			break
		}
		w.Timers = append(w.Timers, orchestration.WorkTimer{ID: t.ID, DueAt: t.DueAt, Condition: t.Condition, Status: t.Status, EventID: t.EventID})
	}
	actions, err := q.WorkActions(ctx, w.ID)
	if err != nil {
		return w, err
	}
	w.HistoryLimited = w.HistoryLimited || len(actions) > 20
	for i, a := range actions {
		if i == 20 {
			break
		}
		w.Actions = append(w.Actions, orchestration.WorkAction{ID: a.ID, Kind: a.Kind, Status: a.CurrentStatus, TaskID: a.TaskID, DeliveryID: a.DeliveryID, Body: a.Body, CreatedAt: a.CreatedAt})
	}
	err = populateWorkDetail(ctx, q, &w)
	return w, err
}

func populateWorkDetail(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem) error {
	watches, err := q.WorkWatches(ctx, w.ID)
	if err != nil {
		return err
	}
	for _, v := range watches {
		w.Watches = append(w.Watches, orchestration.WorkWatch{SourceID: v.SourceID, ThreadKey: v.ThreadKey, Enabled: v.Enabled != 0})
	}
	w.WorkFilePage, err = listWorkFiles(ctx, q, w.ID, 0)
	if err != nil {
		return err
	}
	return populateWorkView(ctx, q, w)
}

func (s *Store) GetWorkItem(ctx context.Context, id string) (orchestration.WorkItem, error) {
	return s.readWorkItem(ctx, id, workItemDetails)
}

func (s *Store) GetCurrentWorkItem(ctx context.Context, id string) (orchestration.WorkItem, error) {
	return s.readWorkItem(ctx, id, currentWorkItemDetails)
}

func (s *Store) readWorkItem(ctx context.Context, id string, project func(context.Context, *sqlgen.Queries, orchestration.WorkItem) (orchestration.WorkItem, error)) (out orchestration.WorkItem, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		w, e := getWorkItem(ctx, q, id)
		if e != nil {
			return e
		}
		out, e = project(ctx, q, w)
		return e
	})
	return
}

func (s *Store) WorkItemDefaults(ctx context.Context, room, policyID string) (out orchestration.WorkItemDefaults, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		if _, e := q.GetRoom(ctx, room); e != nil {
			return missing(e, "The Room")
		}
		actor := actorID(ctx)
		project, e := projectSettings(ctx, q, actor, room)
		if e != nil {
			return e
		}
		var policy orchestration.Policy
		var agent string
		if policyID != "" {
			row, e := q.GetAutomationPolicyID(ctx, policyID)
			if e != nil {
				return missing(e, "The automation policy")
			}
			policy, e = automationPolicy(row)
			if e != nil {
				return e
			}
			if policy.RoomID != room || policy.OwnerUserID != actor {
				return problem("forbidden", "Choose your own policy in this Room.")
			}
		} else if project == nil || !project.Enabled {
			agent, e = q.SuggestedWorkAgent(ctx, sqlgen.SuggestedWorkAgentParams{
				RoomID: room, ActorID: actor,
			})
			if e != nil && e != sql.ErrNoRows {
				return e
			}
		}
		out = orchestration.ProposedWork(time.Now(), project, policy, agent)
		return nil
	})
	return
}
