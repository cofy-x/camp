package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func currentWorkItemDetails(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem) (orchestration.WorkItem, error) {
	w.Evidence, w.Decisions, w.Tasks, w.Timers, w.Actions, w.Watches = []orchestration.WorkEvidence{}, []orchestration.WorkDecision{}, []orchestration.WorkTask{}, []orchestration.WorkTimer{}, []orchestration.WorkAction{}, []orchestration.WorkWatch{}
	if w.WaitCondition != "" {
		timer, err := q.PendingWorkTimer(ctx, w.ID)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return w, err
		}
		if err == nil {
			w.Timers = append(w.Timers, orchestration.WorkTimer{ID: timer.ID, DueAt: timer.DueAt, Condition: timer.Condition, Status: timer.Status, EventID: timer.EventID})
		}
	}
	if w.Status == "completed" || w.Status == "cancelled" {
		row, err := q.WorkClosingDecision(ctx, sqlgen.WorkClosingDecisionParams{WorkItemID: w.ID, Status: w.Status})
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return w, err
		}
		if err == nil {
			var decision orchestration.WorkDecision
			if err = json.Unmarshal([]byte(row.Value), &decision); err != nil {
				return w, err
			}
			decision.Seq = row.Seq
			w.Decisions = append(w.Decisions, decision)
		}
	}
	err := populateWorkDetail(ctx, q, &w)
	return w, err
}

// populateWorkView reads only display facts from related Tasks and the exact
// saved-result Run. Original inputs, instructions, output and file bytes remain
// behind their explicit detail readers.
func populateWorkView(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem) error {
	if err := populateGitHubDelivery(ctx, q, w); err != nil {
		return err
	}
	observedAt := time.Now()
	if s := w.Schedule; s != nil && !s.Paused && w.Status == "waiting" && w.ActiveTaskID == "" {
		hold, err := q.ScheduleStorageHold(ctx, w.ID)
		if err != nil {
			return err
		}
		s.StorageHold = hold
	}
	if s := w.Schedule; s != nil && !s.Paused && s.Access == "write" && len(s.Dates) > 0 {
		if due, err := time.Parse(time.RFC3339Nano, s.Dates[0]); err == nil && !due.After(observedAt) {
			busy, err := q.ScheduleWriterWaiting(ctx, w.ID)
			if err != nil {
				return err
			}
			s.WaitingForFiles = busy
		}
	}
	candidate := *w
	awaiting, err := checkWorkCompletion(ctx, q, &candidate, observedAt)
	if err != nil {
		return err
	}
	w.Result = nil
	execution, err := readWorkExecution(ctx, q, *w)
	if err != nil {
		return err
	}
	w.Execution = execution
	w.ProjectDecision(observedAt, awaiting)
	raw, err := q.WorkResultView(ctx, w.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var result orchestration.WorkResult
	if err = json.Unmarshal([]byte(raw), &result); err != nil {
		return err
	}
	w.Result = &result
	return nil
}

func readWorkExecution(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem) (*orchestration.WorkExecution, error) {
	raw, err := q.WorkExecutionView(ctx, sqlgen.WorkExecutionViewParams{ActiveTaskID: w.ActiveTaskID, WorkItemID: w.ID})
	if errors.Is(err, sql.ErrNoRows) && w.ActiveTaskID == "" {
		return nil, nil
	}
	if err != nil {
		return nil, missing(err, "The collaboration")
	}
	return decodeWorkExecution(raw)
}

// SQL projects the original question for decision planning. Only the current
// decision goes to the client, including when the original was answered.
func decodeWorkExecution(raw string) (*orchestration.WorkExecution, error) {
	var row struct {
		orchestration.WorkExecution
		Question *orchestration.WorkTaskQuestion `json:"question"`
	}
	if err := json.Unmarshal([]byte(raw), &row); err != nil {
		return nil, err
	}
	row.WorkExecution.Question = row.Question
	return &row.WorkExecution, nil
}
