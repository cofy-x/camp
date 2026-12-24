package httpapi

import (
	"net/http"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func validTaskView(w http.ResponseWriter, r *http.Request) bool {
	values := r.URL.Query()["view"]
	if len(values) == 0 || (len(values) == 1 && values[0] == "summary") {
		return true
	}
	writeError(w, 400, "invalid_page", "Choose the summary view.")
	return false
}

func (a *API) taskRoutes(mux *http.ServeMux) {
	register := func(route string, h http.HandlerFunc) { mux.HandleFunc(route, a.authorizeRoute(route, h)) }
	register("GET /api/rooms/{id}/tasks", func(w http.ResponseWriter, r *http.Request) {
		if !validTaskView(w, r) {
			return
		}
		tasks, err := a.store.ListRoomTasks(r.Context(), r.PathValue("id"))
		a.respond(w, r, map[string]any{"tasks": tasks}, err)
	})
	register("GET /api/tasks/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !validTaskView(w, r) {
			return
		}
		task, err := a.store.GetTask(r.Context(), r.PathValue("id"))
		var recovery *storage.TaskRecoveryRun
		if err == nil {
			recovery, err = a.store.TaskRecoveryCandidate(r.Context(), task.ID)
		}
		a.respond(w, r, map[string]any{"task": task, "recoveryRun": recovery}, err)
	})
	register("GET /api/tasks/{id}/inputs", func(w http.ResponseWriter, r *http.Request) {
		after, _, ok := pageNumber(w, r, "after")
		if !ok {
			return
		}
		through, present, ok := pageNumber(w, r, "through")
		if !ok {
			return
		}
		var end *int64
		if present {
			end = &through
		}
		limit, _, ok := pageNumber(w, r, "limit")
		if !ok {
			return
		}
		if limit > storage.TaskInputPageLimit {
			writeError(w, 400, "invalid_page", "Read at most 20 inputs at a time.")
			return
		}
		page, err := a.store.TaskInputsPage(r.Context(), r.PathValue("id"), after, end, int(limit))
		a.respond(w, r, page, err)
	})
	register("GET /api/tasks/{id}/runs", func(w http.ResponseWriter, r *http.Request) {
		limit, _, ok := pageNumber(w, r, "limit")
		if !ok {
			return
		}
		if limit > storage.TaskInputPageLimit || len(r.URL.Query()["cursor"]) > 1 {
			writeError(w, 400, "invalid_page", "Choose one cursor and at most 20 rounds.")
			return
		}
		page, err := a.store.TaskRunsPage(r.Context(), r.PathValue("id"), r.URL.Query().Get("cursor"), int(limit))
		a.respond(w, r, page, err)
	})
	for _, action := range []string{"inputs", "continue"} {
		register("POST /api/tasks/{id}/"+action, func(w http.ResponseWriter, r *http.Request) {
			if !validTaskView(w, r) {
				return
			}
			var in orchestration.TaskOperation
			if !decode(w, r, &in, 32<<10) {
				return
			}

			service := a.remote
			if service == nil {
				writeError(w, 503, "execution_unavailable", "Remote collaboration is not configured.")
				return
			}
			task, err := service.OperateTask(r.Context(), r.PathValue("id"), action, in)
			a.respond(w, r, map[string]any{"task": task}, err)
		})
	}
}
