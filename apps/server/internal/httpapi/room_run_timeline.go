package httpapi

import (
	"net/http"
	"strconv"

	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func (a *API) roomRunTimeline(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	for key, values := range query {
		if (key != "view" && key != "cursor" && key != "limit") || len(values) != 1 {
			writeError(w, 400, "invalid_page", "Choose one timeline view, cursor and limit.")
			return
		}
	}
	cursor := query.Get("cursor")
	limit := 0
	if value, present := query["limit"]; present {
		parsed, err := strconv.Atoi(value[0])
		if err != nil || parsed < 1 || parsed > storage.RoomRunTimelineLimit || strconv.Itoa(parsed) != value[0] {
			writeError(w, 400, "invalid_page", "Read at most 20 execution summaries at a time.")
			return
		}
		limit = parsed
	}
	page, err := a.runReader().RoomRunTimeline(r.Context(), r.PathValue("id"), cursor, limit)
	a.respond(w, r, page, err)
}
