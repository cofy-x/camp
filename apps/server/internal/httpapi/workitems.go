package httpapi

import (
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func (a *API) workItemRoutes(mux *http.ServeMux) {
	register := func(route string, h http.HandlerFunc) { mux.HandleFunc(route, a.authorizeRoute(route, h)) }
	register("POST /api/rooms/{id}/project-settings", func(w http.ResponseWriter, r *http.Request) {
		var in orchestration.ProjectSettingsInput
		if !decode(w, r, &in, 32<<10) {
			return
		}
		out, err := a.store.SaveProjectSettings(r.Context(), r.PathValue("id"), in)
		a.respond(w, r, out, err)
	})
	register("GET /api/project-setting-requests/{id}", func(w http.ResponseWriter, r *http.Request) {
		out, err := a.store.ProjectSettingRequest(r.Context(), r.PathValue("id"), false)
		a.respond(w, r, out, err)
	})
	register("POST /api/project-setting-requests/{id}/cancel", func(w http.ResponseWriter, r *http.Request) {
		var in struct{}
		if !decode(w, r, &in, 4096) {
			return
		}
		out, err := a.store.ProjectSettingRequest(r.Context(), r.PathValue("id"), true)
		a.respond(w, r, out, err)
	})
	register("GET /api/desktop/overview", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RawQuery != "" {
			writeError(w, 400, "invalid_page", "The desktop overview does not accept filters.")
			return
		}
		overview, err := a.store.DesktopOverview(r.Context())
		a.respond(w, r, overview, err)
	})
	register("GET /api/work-items", func(w http.ResponseWriter, r *http.Request) {
		query, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil {
			writeError(w, 400, "invalid_page", "Provide valid URL-encoded Work filters.")
			return
		}
		allowed := map[string]bool{"scope": true, "view": true, "roomId": true, "q": true, "cursor": true, "limit": true}
		for key, values := range query {
			if !allowed[key] || len(values) != 1 || ((key == "scope" || key == "view") && values[0] == "") {
				writeError(w, 400, "invalid_page", "Provide one value for each supported Work filter.")
				return
			}
		}
		limit, present, ok := pageNumber(w, r, "limit")
		if !ok {
			return
		}
		if (present && limit == 0) || limit > 20 {
			writeError(w, 400, "invalid_page", "Read between one and 20 work items at a time.")
			return
		}
		var waitingReason func(string) string
		if a.remote != nil {
			waitingReason = a.remote.WaitingReason
		}
		page, err := a.store.ListWorkItems(r.Context(), storage.WorkListOptions{
			WaitingReason: waitingReason,
			Scope:         query.Get("scope"), View: query.Get("view"), RoomID: query.Get("roomId"),
			Query: query.Get("q"), Cursor: query.Get("cursor"), Limit: int(limit),
		})
		a.respond(w, r, page, err)
	})
	register("GET /api/automation-events/{id}", func(w http.ResponseWriter, r *http.Request) {
		item, err := a.store.GetAutomationEvent(r.Context(), r.PathValue("id"))
		a.respond(w, r, map[string]any{"event": item}, err)
	})
	register("POST /api/rooms/{id}/work-items", func(w http.ResponseWriter, r *http.Request) {
		var in orchestration.WorkItemInput
		if !decode(w, r, &in, 128<<10) {
			return
		}
		var item orchestration.WorkItem
		var err error
		if in.Start && a.remote != nil {
			item, err = a.remote.CreateWorkItem(r.Context(), r.PathValue("id"), in)
		} else {
			item, err = a.store.CreateWorkItem(r.Context(), r.PathValue("id"), in, orchestration.ExecutionBudget{})
		}
		a.respond(w, r, map[string]any{"item": item}, err)
	})
	register("GET /api/work-items/{id}/schedule-preview", func(w http.ResponseWriter, r *http.Request) {
		if a.remote == nil {
			writeError(w, http.StatusServiceUnavailable, "execution_unavailable", "Execution is unavailable.")
			return
		}
		q := r.URL.Query()
		revision, revisionErr := strconv.ParseInt(q.Get("revision"), 10, 64)
		runs, runsErr := strconv.Atoi(q.Get("runs"))
		requests, requestsErr := strconv.Atoi(q.Get("requestsPerRun"))
		var interval int
		var intervalErr error
		if q.Has("intervalMinutes") {
			interval, intervalErr = strconv.Atoi(q.Get("intervalMinutes"))
		}
		for _, values := range q {
			if len(values) != 1 {
				writeError(w, 400, "invalid_work_item", "Provide each schedule option once.")
				return
			}
		}
		if revisionErr != nil || revision <= 0 || runsErr != nil || requestsErr != nil || intervalErr != nil {
			writeError(w, 400, "invalid_work_item", "Review the schedule and its limits.")
			return
		}
		req := orchestration.ScheduleRequest{
			AgentID: q.Get("agentId"),
			ScheduleSpec: orchestration.ScheduleSpec{
				Repeat: q.Get("repeat"), ResumeAt: q.Get("resumeAt"), TimeZone: q.Get("timeZone"),
				IntervalMinutes: interval, Runs: runs, RequestsPerRun: requests,
			},
		}
		preview, err := a.remote.PreviewWorkSchedule(r.Context(), r.PathValue("id"), revision, req)
		a.respond(w, r, preview, err)
	})
	register("GET /api/work-items/{id}/reminder-preview", func(w http.ResponseWriter, r *http.Request) {
		item, err := a.store.GetCurrentWorkItem(r.Context(), r.PathValue("id"))
		var dates []string
		if err == nil {
			q := r.URL.Query()
			dates, err = item.ReminderPreview(orchestration.WorkItemOperation{Repeat: q.Get("repeat"), TimeZone: q.Get("timeZone"), ResumeAt: q.Get("resumeAt")}, time.Now())
		}
		a.respond(w, r, map[string]any{"dates": dates}, err)
	})
	register("GET /api/work-items/{id}", func(w http.ResponseWriter, r *http.Request) {
		var item orchestration.WorkItem
		var err error
		views, present := r.URL.Query()["view"]
		switch {
		case !present:
			item, err = a.store.GetWorkItem(r.Context(), r.PathValue("id"))
		case len(views) == 1 && views[0] == "current":
			item, err = a.store.GetCurrentWorkItem(r.Context(), r.PathValue("id"))
		default:
			writeError(w, http.StatusBadRequest, "invalid_page", "Choose the current Work view or omit view for its detail preview.")
			return
		}
		if a.remote != nil && item.Execution != nil && item.Execution.Status == "queued" {
			item.Execution.WaitingReason = a.remote.WaitingReason(item.Execution.ActiveRunID)
		}
		a.respond(w, r, map[string]any{"item": item}, err)
	})
	register("GET /api/rooms/{id}/work-item-defaults", func(w http.ResponseWriter, r *http.Request) {
		if len(r.URL.Query()["policyId"]) > 1 {
			writeError(w, 400, "invalid_page", "Choose one automation policy.")
			return
		}
		defaults, err := a.store.WorkItemDefaults(r.Context(), r.PathValue("id"), r.URL.Query().Get("policyId"))
		a.respond(w, r, map[string]any{"defaults": defaults}, err)
	})
	register("GET /api/rooms/{id}/work-execution", func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		mode := query.Get("completion")
		if len(query["completion"]) != 1 || (mode != "automatic" && mode != "human") {
			writeError(w, 400, "invalid_work_item", "Choose automatic completion or human confirmation.")
			return
		}
		issue, err := a.store.CheckWorkExecution(r.Context(), r.PathValue("id"), query["agentId"])
		a.respond(w, r, struct {
			Issue *storage.WorkExecutionIssue `json:"issue,omitempty"`
		}{issue}, err)
	})
	register("GET /api/work-items/{id}/files", func(w http.ResponseWriter, r *http.Request) {
		before, _, ok := pageNumber(w, r, "before")
		if !ok {
			return
		}
		page, err := a.store.WorkFiles(r.Context(), r.PathValue("id"), before)
		a.respond(w, r, page, err)
	})
	register("POST /api/work-items/{id}/actions/attach_file", func(w http.ResponseWriter, r *http.Request) {
		var in orchestration.AttachWorkFileInput
		if !decode(w, r, &in, 32<<10) {
			return
		}
		item, err := a.store.AttachWorkFile(r.Context(), r.PathValue("id"), in, a.rooms)
		a.respond(w, r, map[string]any{"item": item}, err)
	})
	register("POST /api/work-items/{id}/actions/{action}", func(w http.ResponseWriter, r *http.Request) {
		var in orchestration.WorkItemOperation
		if !decode(w, r, &in, 128<<10) {
			return
		}
		in.Kind = r.PathValue("action")
		switch in.Kind {
		case "start":
			in.Kind = "execute"
		case "attach":
			in.Kind = "evidence"
		case "archive", "unarchive", "schedule", "pause_schedule", "resume_schedule", "end_schedule", "input", "pause", "resume", "answer", "answer_continue", "wait", "pause_reminder", "resume_reminder", "next_reminder", "end_reminder", "complete", "stop", "delegate", "follow", "unfollow", "authorize", "completion", "retry_delivery", "repair_delivery", "request_judgment", "ignore":
		default:
			writeError(w, 400, "invalid_work_item", "Choose a supported matter action.")
			return
		}
		var item orchestration.WorkItem
		var err error
		if a.remote != nil {
			item, err = a.remote.OperateWorkItem(r.Context(), r.PathValue("id"), in)
		} else {
			item, err = a.store.OperateWorkItem(r.Context(), r.PathValue("id"), in, orchestration.ExecutionBudget{})
		}
		a.respond(w, r, map[string]any{"item": item}, err)
	})
	register("GET /api/work-item-requests/{id}", func(w http.ResponseWriter, r *http.Request) {
		item, err := a.store.WorkItemRequest(r.Context(), r.PathValue("id"))
		a.respond(w, r, map[string]any{"item": item}, err)
	})
	register("POST /api/work-item-requests/{id}/cancel", func(w http.ResponseWriter, r *http.Request) {
		var in struct{}
		if !decode(w, r, &in, 4096) {
			return
		}
		cancelled, err := a.store.CancelWorkItemRequest(r.Context(), r.PathValue("id"))
		a.respond(w, r, map[string]any{"cancelled": cancelled}, err)
	})
}
