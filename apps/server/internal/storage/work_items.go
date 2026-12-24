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

func (s *Store) WorkItems(ctx context.Context, room string, after int64, limit int) (out orchestration.WorkItemPage, err error) {
	if after < 0 || limit < 0 || limit > 20 {
		return out, problem("invalid_page", "Read at most 20 work items at a time.")
	}
	if limit == 0 {
		limit = 20
	}
	out.Items = []orchestration.WorkItem{}
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		if _, e := q.GetRoom(ctx, room); e != nil {
			return missing(e, "The Room")
		}
		rows, e := q.WorkItemsPage(ctx, sqlgen.WorkItemsPageParams{RoomID: room, Seq: after, Limit: int64(limit + 1)})
		if e != nil {
			return e
		}
		out.HasMore = len(rows) > limit
		for i, r := range rows {
			if i == limit {
				break
			}
			w, e := workItemRow(r)
			if e != nil {
				return e
			}
			if !w.Terminal() && (w.ActiveTaskID != "" || w.Question != "") {
				view := w
				if w.ActiveTaskID != "" {
					view.Execution, e = readWorkExecution(ctx, q, w)
					if e != nil {
						return e
					}
				}
				if view.Decision() != nil {
					if e = populateGitHubDelivery(ctx, q, &view); e != nil {
						return e
					}
					w.CurrentDecision = view.Decision()
				}
			}
			out.Items = append(out.Items, w)
			out.NextAfter = w.Seq
		}
		return nil
	})
	return
}

func (s *Store) WorkItemDefaults(ctx context.Context, room, policyID string) (out orchestration.WorkItemDefaults, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		r, e := q.GetRoom(ctx, room)
		if e != nil {
			return missing(e, "The Room")
		}
		out = orchestration.ProposedWork(time.Now())
		out.Project, e = projectSettings(ctx, q, actorID(ctx), room)
		if e != nil {
			return e
		}
		if policyID != "" {
			row, e := q.GetAutomationPolicyID(ctx, policyID)
			if e != nil {
				return missing(e, "The automation policy")
			}
			p, e := automationPolicy(row)
			if e != nil {
				return e
			}
			if p.RoomID != room || p.OwnerUserID != actorID(ctx) {
				return problem("forbidden", "Choose your own policy in this Room.")
			}
			out.Budget = p.ItemBudget.WithDefaults()
			out.ParticipantAgentIDs = append([]string{}, p.ParticipantAgentIDs...)
			out.FirstAgentID = p.FirstAgentID
			out.Execution = orchestration.WorkExecutionAllowance{MaxTurns: p.MaxTurns, MaxModelRequests: min(p.MaxModelRequests, out.Budget.MaxModelRequests)}
			return nil
		}
		members, e := q.ListMembers(ctx, room)
		if e != nil {
			return e
		}
		for _, member := range members {
			if member.Enabled {
				if out.FirstAgentID == "" || member.ID == r.DefaultAgentID.String {
					out.FirstAgentID = member.ID
				}
			}
		}
		if out.FirstAgentID != "" {
			out.ParticipantAgentIDs = []string{out.FirstAgentID}
		}
		if p := out.Project; p != nil && p.Enabled {
			out.Budget = p.Budget
			out.ParticipantAgentIDs = append([]string{}, p.ParticipantAgentIDs...)
			out.FirstAgentID = p.FirstAgentID
			out.Execution.MaxModelRequests = min(orchestration.DefaultWorkRequests, p.Budget.MaxModelRequests)
		}
		return nil
	})
	return
}
