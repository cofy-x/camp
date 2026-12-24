package remoteruns

import (
	"context"
	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/configuration"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

// Pause the real immutable file read while the administrator edits Settings.
// The wrapper and coordination files exist only for this test's Git processes.
func pauseReferenceRead(t *testing.T) (wait, resume func()) {
	t.Helper()
	git, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.Symlink(git, filepath.Join(dir, "real-git")); err != nil {
		t.Fatal(err)
	}
	const wrapper = `#!/bin/sh
dir=${0%/*}
case " $* " in
  *" cat-file blob "*)
    : > "$dir/reading"
    while [ ! -f "$dir/resume" ]; do sleep 0.02; done
    ;;
esac
exec "$dir/real-git" "$@"
`
	if err := os.WriteFile(filepath.Join(dir, "git"), []byte(wrapper), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	wait = func() {
		remoteEventually(t, 5*time.Second, "admission never read the referenced file", func() bool {
			_, err := os.Stat(filepath.Join(dir, "reading"))
			return err == nil
		})
	}
	resume = func() {
		if err := os.WriteFile(filepath.Join(dir, "resume"), nil, 0600); err != nil {
			t.Error(err)
		}
	}
	t.Cleanup(resume)
	return wait, resume
}

func admissionFile(t *testing.T, m *Manager, actor context.Context) []storage.ReferenceInput {
	t.Helper()
	source := t.TempDir()
	if err := os.WriteFile(filepath.Join(source, "brief.txt"), []byte("Room brief"), 0600); err != nil {
		t.Fatal(err)
	}
	id := newID()
	files, err := m.files.Import(actor, id, source)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = m.store.CreateResource(actor, storage.Resource{ID: id, Name: "Brief", CurrentCommit: files.Commit}); err != nil {
		t.Fatal(err)
	}
	return []storage.ReferenceInput{{Kind: "file", ResourceID: id, Commit: files.Commit, Path: "brief.txt"}}
}

func TestAdmissionChecksTheModelRevisionItFreezes(t *testing.T) {
	for _, kind := range []string{"message", "task"} {
		t.Run(kind, func(t *testing.T) {
			m, store, actor, attempt, _ := proxyFixture(t, "http://127.0.0.1:1")
			run, err := store.GetRun(actor, attempt.RunID)
			if err != nil {
				t.Fatal(err)
			}
			room, err := store.GetRoom(actor, run.RoomID)
			if err != nil {
				t.Fatal(err)
			}
			refs := admissionFile(t, m, actor)
			submit := func() (string, error) {
				if kind == "task" {
					task, err := startRemoteSession(m, actor, room.ID, orchestration.WorkItemInput{RequestID: "with-file", Goal: "Review the brief.", ParticipantAgentIDs: []string{run.AgentID}, FirstAgentID: run.AgentID, References: refs})
					return task.Budget.RuntimeKey, err
				}
				result, err := m.Send(actor, room.ID, storage.SendMessageInput{RequestID: "with-file", Content: "Review the brief.", RecipientAgentIDs: []string{run.AgentID}, RunnerRevision: &room.RunnerRevision, References: refs})
				if err != nil || len(result.Runs) != 1 {
					return "", err
				}
				return result.Runs[0].RuntimeKey, nil
			}
			wait, resume := pauseReferenceRead(t)
			done := make(chan error, 1)
			go func() {
				_, err := submit()
				done <- err
			}()
			wait()
			if _, err := m.UpdateModelSettings(actor, configuration.Update{ClearAPIKey: true}); err != nil {
				t.Fatal(err)
			}
			resume()
			if err := <-done; errorCode(err) != "execution_unavailable" {
				t.Fatalf("admission with a cleared connection returned %v", err)
			}
			key := "restored-test-key"
			view, err := m.UpdateModelSettings(actor, configuration.Update{APIKey: &key})
			if err != nil {
				t.Fatal(err)
			}
			revision, err := submit()
			if err != nil || revision != view.Revision {
				t.Fatal("retry did not freeze the restored revision", revision, err)
			}
			if _, err = m.UpdateModelSettings(actor, configuration.Update{ClearAPIKey: true}); err != nil {
				t.Fatal(err)
			}
			if replay, err := submit(); err != nil || replay != revision {
				t.Fatal("the accepted request lost its frozen revision on replay", replay, err)
			}
		})
	}
}

func TestRoomAdmissionResolvesMentionsAfterReadingFiles(t *testing.T) {
	m, store, actor, attempt, _ := proxyFixture(t, "http://127.0.0.1:1")
	run, err := store.GetRun(actor, attempt.RunID)
	if err != nil {
		t.Fatal(err)
	}
	agent, err := store.SaveAgent(actor, storage.Agent{Name: "Editor", Handle: "editor", Enabled: true, Access: "read", PreferredRunnerID: run.RunnerID})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := m.UpdateModelSettings(actor, configuration.Update{ClearAPIKey: true}); err != nil {
		t.Fatal(err)
	}
	input := storage.SendMessageInput{RequestID: "mention-with-file", Content: "@editor review the brief.", References: admissionFile(t, m, actor)}
	wait, resume := pauseReferenceRead(t)
	done := make(chan error, 1)
	go func() {
		_, err := m.Send(actor, run.RoomID, input)
		done <- err
	}()
	wait()
	if err := store.JoinRoom(actor, run.RoomID, agent.ID); err != nil {
		t.Fatal(err)
	}
	resume()
	if err := <-done; errorCode(err) != "execution_unavailable" {
		t.Fatalf("newly addressed Agent received work without a configured model: %v", err)
	}
	if _, found, err := store.FindSendMessage(actor, run.RoomID, input); err != nil || found {
		t.Fatal("declined execution recorded a message receipt", err)
	}
	input.PostOnly = true
	result, err := m.Send(actor, run.RoomID, input)
	if err != nil || len(result.Runs) != 0 || result.Message.ID == "" {
		t.Fatal("post-only discussion required an executor", err)
	}
}
