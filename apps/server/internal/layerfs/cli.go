package layerfs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
)

var basePattern = regexp.MustCompile(`^32[a-f0-9]{64}$`)
var checkpointPattern = regexp.MustCompile(`^12[a-f0-9]{64}$`)

// Each LayerFS CLI process performs exactly one public call. No host
// environment, shell, credential or Docker socket crosses into the Store.
func (r *Runtime) call(ctx context.Context, id, user string, output any, args ...string) error {
	argv := append([]string{cli}, args...)
	return r.run(ctx, id, user, output, append(argv, "--json", "--detail")...)
}

func (r *Runtime) run(ctx context.Context, id, user string, output any, argv ...string) error {
	ctx, cancel := context.WithTimeout(ctx, 190*time.Second)
	defer cancel()
	out, diagnostic := &limitedBuffer{limit: 1 << 20}, &limitedBuffer{limit: 8192}
	code, err := r.Docker.Exec(ctx, id, user, argv, out, diagnostic)
	if err != nil {
		return fmt.Errorf("LayerFS %s outcome unknown: %w", argv[1], err)
	}
	if code != 0 {
		return fmt.Errorf("LayerFS %s failed (%d): %s", argv[1], code, strings.TrimSpace(diagnostic.String()))
	}
	if output != nil {
		if err := json.Unmarshal(out.Bytes(), output); err != nil {
			return fmt.Errorf("Invalid LayerFS %s response: %w", argv[1], err)
		}
	}
	return nil
}

type Checkpoint struct {
	Kind, Head string
}

// Checkpoint is called after Camp has stopped tool admission and reaped
// descendants. A changed parent or an uncertain response blocks reuse.
func (r *Runtime) Checkpoint(ctx context.Context, id, message string) (Checkpoint, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	w, err := r.active(id)
	if err != nil {
		return Checkpoint{}, err
	}
	w.ready = false
	var result struct {
		Commit, Parent, Branch string
		Unchanged, Merged      bool
		OverwrittenCount       int `json:"overwritten_count"`
	}
	if err = r.call(ctx, r.projects[w.ProjectID].storage, commandUser, &result, "workspace", "commit", "host:"+id, "--expected", w.head, "--message="+message); err != nil {
		return Checkpoint{}, err
	}
	if result.Branch != id || result.Merged || result.OverwrittenCount != 0 ||
		result.Unchanged && result.Commit != w.head ||
		!result.Unchanged && (!checkpointPattern.MatchString(result.Commit) || result.Parent != w.head) {
		return Checkpoint{}, errors.New("LayerFS returned an unexpected checkpoint or parent")
	}
	kind := "Committed"
	if result.Unchanged {
		kind = "UpToDate"
	}
	w.head = result.Commit
	w.ready = true
	return Checkpoint{Kind: kind, Head: w.head}, nil
}
