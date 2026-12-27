package orchestration

import (
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

type ScheduleRequest struct {
	ScheduleSpec
	AgentID string `json:"agentId"`
	Grant   string `json:"grant"`
}

// The approved scope is immutable. Progress and the single pending timer are
// updated in the same transaction as task admission or settlement.
type WorkSchedule struct {
	RunnerID    string `json:"runnerId,omitempty"`
	StorageHold string `json:"storageHold,omitempty"`
	ScheduleRequest
	AgentName  string   `json:"agentName"`
	Access     string   `json:"access"`
	RunnerName string   `json:"runnerName"`
	Model      string   `json:"model"`
	MaxTurns   int      `json:"maxTurns"`
	ExpiresAt  string   `json:"expiresAt"`
	Dates      []string `json:"dates"`
	Started    int      `json:"started"`
	Skipped    int      `json:"skipped"`
	Paused     bool     `json:"paused,omitempty"`
	// Through is the latest instant already accounted for, including skipped
	// slots. A backward clock adjustment cannot re-open a past slot.
	Through         string `json:"through,omitempty"`
	LastDueAt       string `json:"lastDueAt,omitempty"`
	WaitingForFiles bool   `json:"waitingForFiles,omitempty"`
	LastOutcome     string `json:"lastOutcome,omitempty"`
}

// A schedule grants automatic judgment per occurrence. Keep a more
// specific completion test even when the Work previously required review.
func (w WorkItemState) ScheduledCriteria() string {
	if w.CompletionCriteria != "" {
		return w.CompletionCriteria
	}
	return w.Goal
}

func (w WorkItemState) CheckSchedule(s WorkSchedule, at time.Time) error {
	n := s.Runs - s.Started
	if w.Expired(at) || n <= 0 || n > w.Budget.MaxTasks-w.Usage.Tasks || n > w.Budget.MaxFollowUps-w.Usage.FollowUps ||
		n*s.RequestsPerRun > w.Budget.MaxModelRequests-w.Usage.ReservedModelRequests {
		return rejection.New("work_budget_exhausted", "The remaining Work allowance must cover every run, follow-up and model request before expiry.")
	}
	return nil
}

// Advance moves the calendar forward after settlement or an explicit resume.
// Slots crossed while busy or paused consume neither requests nor starts.
func (s *WorkSchedule) Advance(at time.Time) int {
	expiry, _ := time.Parse(time.RFC3339Nano, s.ExpiresAt)
	through, _ := time.Parse(time.RFC3339Nano, s.Through)
	if through.After(at) {
		at = through
	}
	skipped := s.Count(through, at, expiry)
	s.Skipped += skipped
	s.Through = at.UTC().Format(time.RFC3339Nano)
	s.Dates = []string{}
	if !s.Paused {
		s.Dates = s.Next(at, expiry, min(3, s.Runs-s.Started))
	}
	return skipped
}

func (w *WorkItemState) EndSchedule() {
	w.Schedule = nil
	if w.ActiveTaskID == "" {
		w.enter("open")
	}
}

func (in WorkItemOperation) checkScheduleChange(w WorkItemState, actor string) error {
	if (in.Kind == "schedule") != (in.Schedule != nil) {
		return rejection.New("invalid_work_item", "Review the schedule before authorizing it.")
	}
	switch in.Kind {
	case "schedule", "resume_schedule", "pause_schedule", "end_schedule":
		if (in.Kind == "schedule" || in.Kind == "resume_schedule") && actor != w.OwnerUserID {
			return rejection.New("forbidden", "Only the owner can authorize scheduled work.")
		}
		if in.Kind != "schedule" && w.Schedule == nil {
			return rejection.New("revision_conflict", "There is no active schedule.")
		}
		if len(in.EvidenceIDs) > 0 || in.Budget != nil || in.ExpiresAt != "" || in.PolicyID != "" || in.Follow || in.SourceEventID != "" || in.MessageID != "" || in.Content != "" || in.FirstAgentID != "" || len(in.ParticipantAgentIDs) > 0 || in.ResumeAt != "" || in.CompletionMode != "" || in.CompletionCriteria != "" {
			return rejection.New("invalid_work_item", "Change the schedule separately from other Work settings.")
		}
	case "stop", "input", "answer", "pause", "resume":
	default:
		if w.Schedule != nil {
			return rejection.New("invalid_work_item", "End the schedule before changing its scope or starting other work.")
		}
	}
	return nil
}
