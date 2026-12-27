package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

const scheduleTurns = 3

func (s *Store) PreviewWorkSchedule(ctx context.Context, id string, revision int64, req orchestration.ScheduleRequest, b orchestration.ExecutionBudget) (out orchestration.WorkSchedule, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if err := requireActor(ctx, q, false); err != nil {
			return err
		}
		w, err := getWorkItem(ctx, q, id)
		if err != nil {
			return err
		}
		if err = w.CheckChange(revision); err != nil {
			return err
		}
		out, err = previewWorkSchedule(ctx, q, w, req, b, time.Now().UTC())
		return err
	})
	return
}

func previewWorkSchedule(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, req orchestration.ScheduleRequest, b orchestration.ExecutionBudget, at time.Time) (out orchestration.WorkSchedule, err error) {
	if w.OwnerUserID != actorID(ctx) {
		return out, problem("forbidden", "Only the owner can authorize scheduled work.")
	}
	if w.Status != "open" || w.ActiveTaskID != "" || w.Question != "" || w.PendingCompletion != nil || w.Reminder != nil || w.Schedule != nil {
		return out, problem("invalid_work_item", "Choose open Work without a current run, question or schedule.")
	}
	expiry, err := time.Parse(time.RFC3339Nano, w.ExpiresAt)
	if err != nil {
		return out, err
	}
	dates, err := req.Preview(at, expiry)
	if err != nil {
		return out, err
	}
	out = orchestration.WorkSchedule{ScheduleRequest: req, MaxTurns: scheduleTurns, ExpiresAt: w.ExpiresAt, Dates: dates}
	if err = w.CheckSchedule(out, at); err != nil {
		return out, err
	}
	err = resolveSchedule(ctx, q, w, &out, b)
	return
}

// Resolve live authority inside the same transaction as admission. The owner
// approves a changing Room HEAD, never a change of project, machine or Agent.
func resolveSchedule(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, s *orchestration.WorkSchedule, b orchestration.ExecutionBudget) error {
	if b.Model == "" || b.RuntimeKey == "" {
		return problem("execution_unavailable", "Configure a model connection in Settings.")
	}
	if err := orchestration.ValidateTaskGoal(w.Goal, b); err != nil {
		return err
	}
	if err := enabledOwner(ctx, q, w.OwnerUserID); err != nil {
		return err
	}
	if err := populateGitHubDelivery(ctx, q, &w); err != nil {
		return err
	}
	files, err := q.HasWorkFiles(ctx, w.ID)
	if err != nil {
		return err
	}
	if w.PolicyID != "" || w.GitHubDelivery != nil || files {
		return problem("invalid_work_item", "Schedule Work with shared Room files only, without rules, attachments or delivery.")
	}
	watches, err := q.WorkWatches(ctx, w.ID)
	if err != nil {
		return err
	}
	for _, watch := range watches {
		if watch.Enabled != 0 {
			return problem("invalid_work_item", "Stop following conversations before scheduling AI work.")
		}
	}
	room, err := q.GetRoom(ctx, w.RoomID)
	if err != nil {
		return missing(err, "The room")
	}
	resource, err := q.GetResource(ctx, room.ResourceID)
	if err != nil {
		return missing(err, "The shared files")
	}
	participants, err := taskParticipants(ctx, q, room, []string{s.AgentID})
	if err != nil {
		return err
	}
	p := participants[0]
	membership, err := q.GetMembership(ctx, sqlgen.GetMembershipParams{RoomID: w.RoomID, AgentID: s.AgentID})
	if err != nil {
		return missing(err, "The Agent membership")
	}
	raw, err := json.Marshal([]any{"scheduled-work-v1", w.ID, w.OwnerUserID, w.Goal, w.ScheduledCriteria(),
		w.RoomID, w.Budget, w.ExpiresAt, s.ScheduleSpec, scheduleTurns,
		p.Agent.ID, p.Agent.Revision, p.Agent.Access, p.RunnerID, membership.CreatedAt, resource.ID, resource.Environment, b})
	if err != nil {
		return err
	}
	s.Grant = remoteHash(raw)
	s.RunnerID = p.RunnerID
	s.AgentName, s.RunnerName, s.Access, s.Model = p.Agent.Name, p.RunnerName, p.Agent.Access, b.Model
	return nil
}

func recheckSchedule(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, b orchestration.ExecutionBudget, at time.Time) error {
	current := *w.Schedule
	if err := resolveSchedule(ctx, q, w, &current, b); err != nil {
		return err
	}
	if current.Grant != w.Schedule.Grant || current.MaxTurns != scheduleTurns {
		return problem("revision_conflict", "The approved Agent, Runner, project or model settings changed.")
	}
	// A current run has already reserved its own allowance.
	if current.Started == current.Runs && w.ActiveTaskID != "" {
		return nil
	}
	return w.CheckSchedule(current, at)
}

func applyScheduleChange(ctx context.Context, q *sqlgen.Queries, c *orchestration.WorkChange, in orchestration.WorkItemOperation, b orchestration.ExecutionBudget) error {
	w := &c.Item
	s := w.Schedule
	at := time.Now().UTC()
	switch in.Kind {
	case "schedule":
		approved, err := previewWorkSchedule(ctx, q, *w, *in.Schedule, b, at)
		if err != nil {
			return err
		}
		if approved.Grant != in.Schedule.Grant {
			return problem("revision_conflict", "The schedule or its permissions changed. Review the schedule again.")
		}
		w.Schedule = &approved
		c.Decision.Schedule = &approved
		w.Wait("Scheduled AI work")
		c.TimerDue = approved.Dates[0]
		cadence := approved.Repeat
		if cadence == "interval" {
			cadence = "every minute"
			if approved.IntervalMinutes != 1 {
				cadence = fmt.Sprintf("every %d minutes", approved.IntervalMinutes)
			}
		}
		c.Decision.Reason = fmt.Sprintf("Authorized %s (%s) on %s with %s, %s from %s in %s. Up to %s, %d turns and %s per run until %s. Use current Room files and judge each run against the approved completion test. No external delivery.", approved.AgentName, approved.Access, approved.RunnerName, approved.Model, cadence, approved.ResumeAt, approved.TimeZone, workCount(approved.Runs, "run"), approved.MaxTurns, workCount(approved.RequestsPerRun, "model request"), approved.ExpiresAt)
		c.Decision.ReasonSource = "system"
	case "end_schedule":
		w.EndSchedule()
	case "pause_schedule":
		if s.Paused {
			return problem("revision_conflict", "This schedule is already paused.")
		}
		s.Paused = true
		s.Dates = []string{}
		if w.ActiveTaskID == "" {
			w.Wait("Schedule paused")
		}
	case "resume_schedule":
		if !s.Paused || w.Status == "needs_attention" {
			return problem("invalid_work_item", "Review the current schedule. End a blocked schedule before authorizing another.")
		}
		if err := recheckSchedule(ctx, q, *w, b, at); err != nil {
			return err
		}
		s.Paused = false
		if w.ActiveTaskID == "" {
			skipped := s.Advance(at)
			if len(s.Dates) == 0 {
				return problem("work_budget_exhausted", "No future start fits before expiry. End this schedule and review the authorization.")
			}
			if skipped > 0 {
				c.Decision.Reason = fmt.Sprintf("Resumed future starts. Skipped %d while paused.", skipped)
				c.Decision.ReasonSource = "system"
			}
			w.Wait("Scheduled AI work")
			c.TimerDue = s.Dates[0]
		}
	}
	return nil
}
