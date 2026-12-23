package layerfs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/gofrs/flock"
)

type Config struct {
	RuntimeDir, DataRoot, Home, Docker string
	MaxArchiveBytes                    int64
}

type installation struct {
	Version, Commit, Image, CommandImage string
}

type PrepareRequest struct {
	SourceDir, BaselineKey, EnvironmentKey string
}

type PreparedProject struct {
	ProjectID string
	Reused    bool
}

type CreateRequest struct {
	ProjectID, RunID string
}

type Workspace struct {
	WorkspaceID, ProjectID, MountPath, ContainerID string
	UID, GID                                       int
}

type project struct {
	volume, storage, base string
}

type mount struct {
	Workspace
	head          string
	ready, closed bool
}

// Runtime owns only reconstructible execution state. Git and the Runner
// journal remain authoritative. Docker labels survive even a crash between
// creation and the response carrying the new container ID.
type Runtime struct {
	Docker     *Docker
	install    installation
	config     Config
	lock       *flock.Flock
	mu         sync.Mutex
	projects   map[string]*project
	workspaces map[string]*mount
}

var imagePattern = regexp.MustCompile(`^sha256:[a-f0-9]{64}$`)
var commitPattern = regexp.MustCompile(`^[a-f0-9]{40}$`)

func Open(ctx context.Context, config Config) (*Runtime, error) {
	if runtime.GOOS != "linux" || runtime.GOARCH != "amd64" {
		return nil, errors.New("LayerFS execution requires Linux amd64")
	}
	if config.MaxArchiveBytes == 0 {
		config.MaxArchiveBytes = 256 << 20
	}
	if config.MaxArchiveBytes < 1024 || config.MaxArchiveBytes > 512<<20 {
		return nil, errors.New("Invalid archive byte budget")
	}
	var err error
	config.Home = filepath.Clean(config.Home)
	if !filepath.IsAbs(config.DataRoot) || !filepath.IsAbs(config.RuntimeDir) || filepath.Dir(config.Home) != filepath.Clean(config.DataRoot) {
		return nil, errors.New("LayerFS needs an absolute runtime path and a private home in Runner storage")
	}
	config.DataRoot, err = filepath.EvalSymlinks(config.DataRoot)
	if err != nil {
		return nil, err
	}
	config.Home = filepath.Join(config.DataRoot, filepath.Base(config.Home))
	if err = os.Mkdir(config.Home, 0700); err != nil && !os.IsExist(err) {
		return nil, err
	}
	info, err := os.Lstat(config.Home)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("LayerFS home must be a private directory")
	}
	if config.Docker == "" {
		config.Docker = "/var/run/docker.sock"
	}
	docker, err := NewDocker(config.Docker)
	if err != nil {
		return nil, err
	}
	r := &Runtime{Docker: docker, config: config, lock: flock.New(filepath.Join(config.Home, "owner.lock")), projects: map[string]*project{}, workspaces: map[string]*mount{}}
	locked, err := r.lock.TryLock()
	if err != nil || !locked {
		docker.Close()
		return nil, errors.Join(errors.New("LayerFS home already has an active owner"), err)
	}
	// Clean the previous execution epoch before opening any Store, even if
	// the newly installed images differ from the previous Runner's images.
	if err = r.sweep(ctx); err == nil {
		err = r.loadImages(ctx)
	}
	if err != nil {
		docker.Close()
		return nil, errors.Join(err, r.lock.Close())
	}
	return r, nil
}

func (r *Runtime) loadImages(ctx context.Context) error {
	manifest, err := os.ReadFile(filepath.Join(r.config.RuntimeDir, "installed.json"))
	if err != nil {
		return fmt.Errorf("Install the pinned LayerFS runtime: %w", err)
	}
	revision, err := os.ReadFile(filepath.Join(r.config.RuntimeDir, "revision"))
	if err != nil {
		return err
	}
	pin := &r.install
	if json.Unmarshal(manifest, pin) != nil || pin.Version != "2.0.0" || !commitPattern.MatchString(pin.Commit) || pin.Commit != strings.TrimSpace(string(revision)) {
		return errors.New("Invalid LayerFS runtime manifest")
	}
	for role, id := range map[string]string{"layerfs": pin.Image, "command": pin.CommandImage} {
		if !imagePattern.MatchString(id) {
			return errors.New("Invalid LayerFS image identity")
		}
		var image struct {
			ID, Os, Architecture string
			Config               struct{ Labels map[string]string }
		}
		if err := r.Docker.json(ctx, "GET", "/images/"+id+"/json", nil, &image); err != nil {
			return err
		}
		if image.ID != id || image.Os != "linux" || image.Architecture != "amd64" || image.Config.Labels["camp.runtime"] != role || image.Config.Labels["camp.layerfs.commit"] != pin.Commit {
			return fmt.Errorf("Installed %s image does not match the pinned build", role)
		}
	}
	return nil
}

func (r *Runtime) Version() string { return r.install.Version }
func (r *Runtime) Identity() string {
	return r.install.Commit + "/" + r.install.Image + "/" + r.install.CommandImage
}

func identity(prefix string, values ...string) string {
	encoded, _ := json.Marshal(values)
	sum := sha256.Sum256(encoded)
	return prefix + "-" + hex.EncodeToString(sum[:20])
}

func (r *Runtime) Prepare(ctx context.Context, request PrepareRequest) (PreparedProject, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return PreparedProject{}, err
	}
	if r.lock == nil || request.BaselineKey == "" {
		return PreparedProject{}, errors.New("Preparation requires an open runtime and frozen baseline")
	}
	source, err := filepath.EvalSymlinks(request.SourceDir)
	if err != nil {
		return PreparedProject{}, err
	}
	relative, err := filepath.Rel(r.config.DataRoot, source)
	if err != nil || relative == "." || !filepath.IsLocal(relative) {
		return PreparedProject{}, errors.New("LayerFS import must remain inside Runner storage")
	}
	info, err := os.Stat(source)
	if err != nil || !info.IsDir() {
		return PreparedProject{}, errors.New("LayerFS import requires a directory")
	}
	id := identity("p", r.Identity(), request.BaselineKey, request.EnvironmentKey)
	if existing := r.projects[id]; existing != nil {
		if existing.storage == "" {
			return PreparedProject{}, errors.New("LayerFS initialization was interrupted")
		}
		return PreparedProject{ProjectID: id, Reused: true}, nil
	}
	p := &project{}
	r.projects[id] = p
	if err = r.initialize(ctx, id, p, source); err != nil {
		p.storage = ""
		return PreparedProject{}, fmt.Errorf("Prepare LayerFS project: %w", err)
	}
	return PreparedProject{ProjectID: id}, nil
}

// A Run gets one fork and one command container. A failed allocation is
// never repeated. The caller closes any partially allocated workspace.
func (r *Runtime) Create(ctx context.Context, request CreateRequest) (Workspace, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return Workspace{}, err
	}
	p := r.projects[request.ProjectID]
	if r.lock == nil || p == nil || p.storage == "" || request.RunID == "" {
		return Workspace{}, errors.New("LayerFS workspace needs a prepared project and Run ID")
	}
	name := identity("w", request.ProjectID, request.RunID)
	if r.workspaces[name] != nil {
		return Workspace{}, errors.New("This attempt already allocated a LayerFS workspace")
	}
	w := &mount{Workspace: Workspace{WorkspaceID: name, ProjectID: request.ProjectID, UID: 501, GID: 20}, head: p.base}
	r.workspaces[name] = w
	var fork struct{ Commit string }
	if err := r.call(ctx, p.storage, commandUser, &fork, "branch", "fork", projectName, name, "main"); err != nil {
		return w.Workspace, err
	}
	if fork.Commit != p.base {
		return w.Workspace, errors.New("The LayerFS fork changed its frozen baseline")
	}
	target := "/workspaces/" + name
	if err := r.run(ctx, p.storage, commandUser, nil, "/bin/mkdir", "-m", "0700", target); err != nil {
		return w.Workspace, err
	}
	var mounted struct{ Workspace, Path string }
	if err := r.call(ctx, p.storage, commandUser, &mounted, "workspace", "mount", projectName, name, "--host", "--name", name, "--path", target, "--allow-other"); err != nil {
		return w.Workspace, err
	}
	if mounted.Workspace != "host:"+name || mounted.Path != target {
		return w.Workspace, errors.New("Unexpected LayerFS mount identity")
	}
	w.MountPath = target
	var err error
	w.ContainerID, err = r.commandContainer(ctx, w.Workspace)
	if err != nil {
		return w.Workspace, err
	}
	w.ready = true
	return w.Workspace, nil
}

func (r *Runtime) active(id string) (*mount, error) {
	w := r.workspaces[id]
	if r.lock == nil || w == nil || !w.ready || w.closed {
		return nil, errors.New("LayerFS workspace is unavailable")
	}
	return w, nil
}

func (r *Runtime) CloseWorkspace(ctx context.Context, id string, discard bool) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	w := r.workspaces[id]
	if r.lock == nil || w == nil {
		return errors.New("Unknown LayerFS workspace")
	}
	if w.closed {
		return nil
	}
	w.ready = false
	if w.ContainerID != "" {
		if err := r.removeContainer(ctx, w.ContainerID, w.ProjectID, "command"); err != nil {
			return err
		}
	}
	if w.MountPath == "" {
		return errors.New("LayerFS mount outcome is unknown. Restart this Runner before reuse")
	}
	args := []string{"workspace", "unmount", "host:" + id}
	if discard {
		args = append(args, "--discard")
	}
	if err := r.call(ctx, r.projects[w.ProjectID].storage, commandUser, nil, args...); err != nil {
		return err
	}
	w.closed = true
	return nil
}

func (r *Runtime) RemoveProject(ctx context.Context, id string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	p := r.projects[id]
	if r.lock == nil || p == nil || p.storage == "" {
		return errors.New("LayerFS project is unavailable")
	}
	for _, w := range r.workspaces {
		if w.ProjectID == id && !w.closed {
			return errors.New("Cannot evict a project with open workspaces")
		}
	}
	if err := r.removeContainer(ctx, p.storage, id, "storage"); err != nil {
		return err
	}
	if err := r.removeStore(ctx, id, p.volume); err != nil {
		return err
	}
	for name, w := range r.workspaces {
		if w.ProjectID == id {
			delete(r.workspaces, name)
		}
	}
	delete(r.projects, id)
	return nil
}

func (r *Runtime) Close() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.lock == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	err := r.sweep(ctx)
	r.Docker.Close()
	err = errors.Join(err, r.lock.Close())
	r.lock = nil
	return err
}
