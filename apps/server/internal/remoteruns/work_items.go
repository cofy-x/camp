package remoteruns

import (
	"context"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func (m *Manager) OperateWorkItem(ctx context.Context, id string, in orchestration.WorkItemOperation) (orchestration.WorkItem, error) {
	// Resolve committed intent before today's model/route readiness can change
	// the outcome of an uncertain accepted request.
	if old, found, err := m.store.FindWorkItemOperation(ctx, id, in); err != nil || found {
		return old, err
	}
	if in.InputFiles != nil && (in.Kind == "execute" || in.Kind == "answer_continue") {
		refs, err := m.store.PreflightWorkFiles(ctx, id, in)
		if err != nil {
			return orchestration.WorkItem{}, err
		}
		for _, ref := range refs {
			if _, err = m.files.ReadFile(ctx, ref.ResourceID, ref.Commit, ref.Path); err != nil {
				return orchestration.WorkItem{}, problem("invalid_reference", "An attached version is unavailable. Review the selected files before starting.")
			}
		}
	}
	var budget orchestration.ExecutionBudget
	if in.RequiresNewTask() || in.Kind == "schedule" || in.Kind == "resume_schedule" {
		var err error
		budget, err = m.executionBudget()
		if err != nil {
			return orchestration.WorkItem{}, err
		}
	}
	w, err := m.store.OperateWorkItem(ctx, id, in, budget)
	if err == nil {
		// Interrupt local work only after the durable stop has committed.
		// The scheduler also observes the cancellation after a restart.
		if in.Kind == "stop" && w.ActiveTaskID != "" {
			m.stopTaskPreparation(w.ActiveTaskID)
			if session, e := m.store.GetTask(ctx, w.ActiveTaskID); e == nil && session.WorkItemID == w.ID && session.ActiveRunID != "" {
				if lease, e := m.store.GetRunAttempt(ctx, session.ActiveRunID); e == nil {
					m.stopProxy(lease.ID)
				}
			}
		}
		m.Wake()
	}
	return w, err
}

func (m *Manager) PreviewWorkSchedule(ctx context.Context, id string, revision int64, req orchestration.ScheduleRequest) (orchestration.WorkSchedule, error) {
	b, err := m.executionBudget()
	if err != nil {
		return orchestration.WorkSchedule{}, err
	}
	return m.store.PreviewWorkSchedule(ctx, id, revision, req, b)
}

func (m *Manager) CreateWorkItem(ctx context.Context, room string, in orchestration.WorkItemInput) (orchestration.WorkItem, error) {
	if old, found, err := m.store.FindCreateWorkItem(ctx, room, in); err != nil || found {
		return old, err
	}
	if !in.Start {
		return m.store.CreateWorkItem(ctx, room, in, orchestration.ExecutionBudget{})
	}
	if err := m.validateReferenceFiles(ctx, room, in.References); err != nil {
		return orchestration.WorkItem{}, err
	}
	budget, err := m.executionBudget()
	if err != nil {
		return orchestration.WorkItem{}, err
	}
	w, err := m.store.CreateWorkItem(ctx, room, in, budget)
	if err == nil {
		m.Wake()
	}
	return w, err
}
