package layerfs

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

const (
	ownerLabel    = "camp.layerfs.home"
	projectLabel  = "camp.layerfs.project"
	roleLabel     = "camp.layerfs.role"
	commandUser   = "501:20"
	commandMemory = 1 << 30
	commandCPUs   = 2_000_000_000
	commandPIDs   = 256
	projectName   = "camp/project"
	cli           = "/opt/camp/layerfs/bin/layerfs"
)

var projectPattern = regexp.MustCompile(`^p-[a-f0-9]{40}$`)
var volumePattern = regexp.MustCompile(`^camp-store-[a-f0-9]{32}$`)

func (r *Runtime) labels(project, role string) map[string]string {
	return map[string]string{ownerLabel: r.config.Home, projectLabel: project, roleLabel: role}
}

func (r *Runtime) owns(labels map[string]string, project, role string) bool {
	return labels[ownerLabel] == r.config.Home && projectPattern.MatchString(project) && labels[projectLabel] == project && labels[roleLabel] == role
}

type volume struct {
	Name, Driver    string
	Labels, Options map[string]string
}

func (r *Runtime) checkVolume(v volume, project, name string) error {
	if !volumePattern.MatchString(name) || v.Name != name || v.Driver != "local" || len(v.Options) != 0 || !r.owns(v.Labels, project, "store") {
		return errors.New("LayerFS volume ownership or placement changed")
	}
	return nil
}

func (r *Runtime) mountRoot(project string) string {
	return filepath.Join(r.config.Home, project)
}

// The read-only import and the unprivileged FUSE daemon have disjoint
// lifetimes. No baseline path remains mounted when commands are admitted.
func (r *Runtime) initialize(ctx context.Context, id string, p *project, source string) error {
	var nonce [16]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return err
	}
	p.volume = "camp-store-" + hex.EncodeToString(nonce[:])
	var v volume
	if err := r.Docker.json(ctx, "POST", "/volumes/create", map[string]any{
		"Name": p.volume, "Driver": "local", "Labels": r.labels(id, "store"),
	}, &v); err != nil {
		return err
	}
	if err := r.checkVolume(v, id, p.volume); err != nil {
		return err
	}
	root := r.mountRoot(id)
	if err := os.Mkdir(root, 0700); err != nil {
		return err
	}
	if err := os.Chown(root, 501, 20); err != nil {
		return err
	}
	init, err := r.start(ctx, id, "init", p.volume, source, "/seed")
	if err != nil {
		return err
	}
	var store struct{ Profile string }
	if err = r.call(ctx, init, "0:0", &store, "store", "create", "camp"); err != nil {
		return err
	}
	if store.Profile != "normal" {
		return errors.New("Unexpected LayerFS Store profile")
	}
	var base struct{ Commit string }
	if err = r.call(ctx, init, "0:0", &base, "project", "init", projectName, "/seed", "--timeout", "180000"); err != nil {
		return err
	}
	if !basePattern.MatchString(base.Commit) {
		return errors.New("Invalid LayerFS initial layer")
	}
	p.base = base.Commit
	if err = r.run(ctx, init, "0:0", nil, "/bin/chown", "-R", commandUser, "/store"); err != nil {
		return err
	}
	if err = r.removeContainer(ctx, init, id, "init"); err != nil {
		return err
	}
	p.storage, err = r.start(ctx, id, "storage", p.volume, root, "/workspaces")
	return err
}

func (r *Runtime) commandContainer(ctx context.Context, w Workspace) (string, error) {
	source := filepath.Join(r.mountRoot(w.ProjectID), w.WorkspaceID)
	if err := checkMount(source); err != nil {
		return "", err
	}
	id, err := r.start(ctx, w.ProjectID, "command", "", source, w.MountPath)
	if err != nil {
		return id, err
	}
	// Confirm the execution boundary before copying any references or admitting tools.
	var state struct {
		containerState
		Image      string
		Config     struct{ Labels map[string]string }
		Mounts     []struct{ Source, Destination string }
		HostConfig struct {
			NetworkMode                             string
			Privileged                              bool
			Devices                                 []any
			Memory, MemorySwap, NanoCpus, PidsLimit int64
		}
	}
	if err := r.Docker.json(ctx, "GET", "/containers/"+id+"/json", nil, &state); err != nil {
		return id, err
	}
	host := state.HostConfig
	if state.ID != id || !state.State.Running || state.Image != r.install.CommandImage || !r.owns(state.Config.Labels, w.ProjectID, "command") ||
		len(state.Mounts) != 1 || state.Mounts[0].Source != source || state.Mounts[0].Destination != w.MountPath ||
		host.NetworkMode != "none" || host.Privileged || len(host.Devices) != 0 ||
		host.Memory != commandMemory || host.MemorySwap != commandMemory || host.NanoCpus != commandCPUs || host.PidsLimit != commandPIDs {
		return id, errors.New("Docker did not confirm the command container identity, isolation or resource limits")
	}
	return id, nil
}

// The command container has one bind mount. Only storage has a FUSE
// device and a shared parent for propagating new mounts back to Camp.
func (r *Runtime) start(ctx context.Context, project, role, volume, source, target string) (string, error) {
	image, user := r.install.Image, "0:0"
	host := map[string]any{"NetworkMode": "none", "Init": true, "Memory": 4 << 30, "NanoCpus": 4_000_000_000, "PidsLimit": 512}
	bind := map[string]any{"Type": "bind", "Source": source, "Target": target}
	mounts := []map[string]any{bind}
	if volume != "" {
		mounts = append(mounts, map[string]any{"Type": "volume", "Source": volume, "Target": "/store", "VolumeOptions": map[string]any{"NoCopy": true}})
	}
	switch role {
	case "init":
		bind["ReadOnly"] = true
	case "storage":
		user = commandUser
		host["Devices"] = []map[string]string{{"PathOnHost": "/dev/fuse", "PathInContainer": "/dev/fuse", "CgroupPermissions": "rwm"}}
		host["CapAdd"] = []string{"SYS_ADMIN"}
		host["SecurityOpt"] = []string{"apparmor=unconfined"}
		bind["BindOptions"] = map[string]string{"Propagation": "rshared"}
	case "command":
		image = r.install.CommandImage
		host["Memory"], host["MemorySwap"] = commandMemory, commandMemory
		host["NanoCpus"], host["PidsLimit"] = commandCPUs, commandPIDs
		host["CapDrop"] = []string{"ALL"}
		host["CapAdd"] = []string{"DAC_OVERRIDE", "CHOWN", "FOWNER"}
		host["SecurityOpt"] = []string{"no-new-privileges"}
		bind["BindOptions"] = map[string]string{"Propagation": "rslave"}
	default:
		return "", errors.New("Unknown LayerFS container role")
	}
	host["Mounts"] = mounts
	var created struct{ ID string }
	if err := r.Docker.json(ctx, "POST", "/containers/create", map[string]any{
		"Image": image, "User": user, "Labels": r.labels(project, role), "HostConfig": host,
		"Entrypoint": []string{"/usr/bin/sleep"}, "Cmd": []string{"infinity"},
	}, &created); err != nil {
		return "", err
	}
	if err := validContainer(created.ID); err != nil {
		return "", err
	}
	if err := r.Docker.json(ctx, "POST", "/containers/"+created.ID+"/start", nil, nil); err != nil {
		return created.ID, err
	}
	return created.ID, nil
}

func (r *Runtime) removeContainer(ctx context.Context, id, project, role string) error {
	if err := validContainer(id); err != nil {
		return err
	}
	var info struct {
		containerState
		Config struct{ Labels map[string]string }
	}
	target := "/containers/" + id
	if err := r.Docker.json(ctx, "GET", target+"/json", nil, &info); err != nil {
		return err
	}
	if info.ID != id || !r.owns(info.Config.Labels, project, role) {
		return errors.New("Unexpected LayerFS container ownership")
	}
	if info.State.Running {
		if err := r.Docker.Stop(ctx, id, 2*time.Second); err != nil {
			return err
		}
	}
	return r.Docker.json(ctx, "DELETE", target+"?force=false", nil, nil)
}

func validRole(role string) bool { return role == "command" || role == "init" || role == "storage" }

func (r *Runtime) removeStore(ctx context.Context, project, name string) error {
	if !volumePattern.MatchString(name) {
		return errors.New("Invalid LayerFS volume name")
	}
	var v volume
	if err := r.Docker.json(ctx, "GET", "/volumes/"+name, nil, &v); err != nil {
		return err
	}
	if err := r.checkVolume(v, project, name); err != nil {
		return err
	}
	if err := clearMounts(r.mountRoot(project)); err != nil {
		return err
	}
	return r.Docker.json(ctx, "DELETE", "/volumes/"+name+"?force=false", nil, nil)
}

// Startup and shutdown use the same exclusive inventory. Stop writers
// before storage, then reclaim only volumes owned by this Runner home.
func (r *Runtime) sweep(ctx context.Context) error {
	filter, _ := json.Marshal(map[string][]string{"label": {ownerLabel + "=" + r.config.Home}})
	query := "filters=" + url.QueryEscape(string(filter))
	var rows []struct {
		ID     string
		Labels map[string]string
	}
	if err := r.Docker.json(ctx, "GET", "/containers/json?all=true&"+query, nil, &rows); err != nil {
		return err
	}
	for _, row := range rows {
		if !validRole(row.Labels[roleLabel]) || !r.owns(row.Labels, row.Labels[projectLabel], row.Labels[roleLabel]) || validContainer(row.ID) != nil {
			return errors.New("Docker returned a container outside the private LayerFS home")
		}
	}
	for _, role := range []string{"command", "init", "storage"} {
		for _, row := range rows {
			if row.Labels[roleLabel] == role {
				if err := r.removeContainer(ctx, row.ID, row.Labels[projectLabel], role); err != nil {
					return fmt.Errorf("Remove LayerFS %s: %w", role, err)
				}
			}
		}
	}
	var inventory struct {
		Volumes  []volume
		Warnings []string
	}
	if err := r.Docker.json(ctx, "GET", "/volumes?"+query, nil, &inventory); err != nil {
		return err
	}
	if len(inventory.Warnings) > 0 {
		return errors.New("Incomplete Docker volume inventory")
	}
	for _, v := range inventory.Volumes {
		id := v.Labels[projectLabel]
		if err := r.checkVolume(v, id, v.Name); err != nil {
			return err
		}
		if err := r.removeStore(ctx, id, v.Name); err != nil {
			return fmt.Errorf("Remove LayerFS store: %w", err)
		}
	}
	return nil
}
