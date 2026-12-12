package remoteruns

import (
	"database/sql"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func TestStartupInterruptsOnlyActiveHistoricalLocalRuns(t *testing.T) {
	m, store, actor, remote, _ := proxyFixture(t, "http://127.0.0.1:1")
	modern, err := store.GetRun(actor, remote.RunID)
	if err != nil {
		t.Fatal(err)
	}
	agent, err := store.CreateRoomAgent(actor, modern.RoomID, storage.Agent{Name: "Local writer", Handle: "local-writer", Access: "read", Enabled: true, PreferredRunnerID: remote.RunnerID})
	if err != nil {
		t.Fatal(err)
	}
	request := func(id string) storage.Run {
		t.Helper()
		result, err := m.Send(actor, modern.RoomID, storage.SendMessageInput{RequestID: id, Content: "Retain the original request.", RecipientAgentIDs: []string{agent.ID}})
		if err != nil || len(result.Runs) != 1 {
			t.Fatal(result, err)
		}
		return result.Runs[0]
	}
	active := request("active")
	queued := request("queued")
	db, err := sql.Open("sqlite", filepath.Join(m.config.DataDir, "camp.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, run := range []storage.Run{active, queued} {
		if _, err := db.ExecContext(t.Context(), `UPDATE runs SET snapshot=json_remove(snapshot,'$.runnerId','$.runnerName') WHERE id=?`, run.ID); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.ExecContext(t.Context(), "UPDATE runs SET status='running' WHERE id=?", active.ID); err != nil {
		t.Fatal(err)
	}
	// An existing active Run with a missing progress projection must remain visible to recovery.
	if _, err := db.ExecContext(t.Context(), "DELETE FROM run_progress WHERE run_id=?", active.ID); err != nil {
		t.Fatal(err)
	}
	if err := m.recover(t.Context()); errorCode(err) != "not_found" {
		t.Fatal("an incomplete historical projection hid pending recovery", err)
	}
	if _, err := db.ExecContext(t.Context(), "INSERT INTO run_progress(run_id,updated_at,output_bytes) VALUES(?,?,0)", active.ID, active.UpdatedAt); err != nil {
		t.Fatal(err)
	}
	// A mismatched historical snapshot may not redirect settlement to another Run.
	if _, err := db.ExecContext(t.Context(), `UPDATE runs SET snapshot=json_set(snapshot,'$.id',?) WHERE id=?`, modern.ID, active.ID); err != nil {
		t.Fatal(err)
	}
	if err := m.recover(t.Context()); errorCode(err) != "invalid_run" {
		t.Fatal("mismatched local execution identity was accepted", err)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE runs SET snapshot=json_set(snapshot,'$.id',?) WHERE id=?`, active.ID, active.ID); err != nil {
		t.Fatal(err)
	}
	// A remote attempt's private result shape belongs to its own recovery path.
	if _, err := db.ExecContext(t.Context(), `UPDATE runs SET snapshot=json_set(snapshot,'$.files','opaque remote result') WHERE id=?`, modern.ID); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := m.recover(t.Context()); err != nil {
			t.Fatal(err)
		}
		recovered, err := store.GetRun(actor, active.ID)
		if err != nil || recovered.Status != "interrupted" || recovered.RunnerID != "" || recovered.Prompt != active.Prompt || recovered.OriginMessageID != active.OriginMessageID || !strings.Contains(recovered.Error, "before the remote-runner upgrade") {
			t.Fatal("lost the original local execution", recovered, err)
		}
		waiting, err := store.GetRun(actor, queued.ID)
		if err != nil || waiting.Status != "queued" || waiting.RunnerID != "" {
			t.Fatal("unassigned queue was reinterpreted at startup", waiting, err)
		}
	}
	var remoteStatus string
	var completions int
	if err := db.QueryRowContext(t.Context(), "SELECT status FROM runs WHERE id=?", modern.ID).Scan(&remoteStatus); err != nil || remoteStatus != modern.Status {
		t.Fatal("recovery changed the remote attempt", remoteStatus, err)
	}
	if err := db.QueryRowContext(t.Context(), "SELECT count(*) FROM messages WHERE run_id=?", active.ID).Scan(&completions); err != nil || completions != 1 {
		t.Fatal("repeated restart duplicated the completion", completions, err)
	}
}

func TestSaturatedSchedulerSettlesRevokedHistoricalQueue(t *testing.T) {
	m, store, actor, active, _ := proxyFixture(t, "http://127.0.0.1:1")
	m.config.Concurrency = 1
	current, err := store.GetRun(actor, active.RunID)
	if err != nil {
		t.Fatal(err)
	}
	room, err := store.GetRoom(actor, current.RoomID)
	if err != nil {
		t.Fatal(err)
	}
	request := func(id string) storage.Run {
		t.Helper()
		result, err := m.Send(actor, current.RoomID, storage.SendMessageInput{RequestID: id, Content: "Retain the original request.", RecipientAgentIDs: []string{current.AgentID}, RunnerRevision: &room.RunnerRevision})
		if err != nil || len(result.Runs) != 1 {
			t.Fatal(result, err)
		}
		return result.Runs[0]
	}
	earlier := request("queued-remote")
	local := request("revoked-local")
	db, err := sql.Open("sqlite", filepath.Join(m.config.DataDir, "camp.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	const reason = "The requesting member was disabled."
	if _, err := db.ExecContext(t.Context(), `UPDATE runs SET snapshot=json_set(json_remove(snapshot,'$.runnerId','$.runnerName'),'$.cancellationReason',?) WHERE id=?`, reason, local.ID); err != nil {
		t.Fatal(err)
	}
	queue, err := store.ListQueuedRuns(actor)
	if err != nil || len(queue) != 2 || queue[0].ID != earlier.ID || queue[1].CancellationReason != reason {
		t.Fatal("missing the remote predecessor or the historical revocation", err)
	}
	if err := m.tick(t.Context()); err != nil {
		t.Fatal(err)
	}
	settled, err := store.GetRun(actor, local.ID)
	if err != nil || settled.Status != "cancelled" || settled.CancellationReason != reason || settled.RunnerID != "" || settled.OriginMessageID != local.OriginMessageID {
		t.Fatalf("historical revocation waited for admission capacity: status=%s reason=%q err=%v", settled.Status, settled.CancellationReason, err)
	}
	queue, err = store.ListQueuedRuns(actor)
	if err != nil || len(queue) != 1 || queue[0].ID != earlier.ID || queue[0].AttemptID != "" {
		t.Fatal("saturated scheduler changed the preceding remote request", err)
	}
}
