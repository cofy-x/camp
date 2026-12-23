package storage

import (
	"encoding/json"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

const MaxTextSize = 1 << 20

func problem(code, message string) error { return rejection.New(code, message) }

type Preferences struct {
	Wallpaper    string `json:"wallpaper"`
	IconSnap     bool   `json:"iconSnap"`
	ControlStrip bool   `json:"controlStrip"`
}

type PreferencesPatch struct {
	Wallpaper    *string `json:"wallpaper"`
	IconSnap     *bool   `json:"iconSnap"`
	ControlStrip *bool   `json:"controlStrip"`
}

type Bootstrap struct {
	Preferences          Preferences     `json:"preferences"`
	Layout               json.RawMessage `json:"layout"`
	WorkspaceEventCursor int64           `json:"workspaceEventCursor"`
}
