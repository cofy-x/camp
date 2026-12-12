package httpapi

import (
	"net/http"
)

func (a *API) runSummary(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	if len(query) != 1 || len(query["view"]) != 1 || query.Get("view") != "summary" {
		writeError(w, http.StatusBadRequest, "invalid_page", "Choose the summary view or omit view for the full execution.")
		return
	}
	item, err := a.runReader().GetRunSummary(r.Context(), r.PathValue("id"))
	a.respond(w, r, map[string]any{"run": item}, err)
}
