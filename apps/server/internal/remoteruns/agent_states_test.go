package remoteruns

import (
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func TestAgentStatesMatchesQueueAndActivePriorityWithoutOriginalPayloads(t *testing.T) {
	m, s, actor, attempt, _ := proxyFixture(t, "http://127.0.0.1:1")
	active, err := s.GetRun(actor, attempt.RunID)
	if err != nil {
		t.Fatal(err)
	}
	room, err := s.GetRoom(actor, active.RoomID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = m.Send(actor, room.ID, storage.SendMessageInput{RequestID: "queued-behind-active", Content: "Wait", RecipientAgentIDs: []string{active.AgentID}, RunnerRevision: &room.RunnerRevision}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RecordAttemptEvent(actor, active.RunnerID, attempt.ID, 1, "assistant", strings.Repeat("PRIVATE_OUTPUT", 500), strings.Repeat("d", 64)); err != nil {
		t.Fatal(err)
	}
	for i, phase := range []string{"running", "checking", "cancelling"} {
		if phase == "cancelling" {
			_, err = s.CancelRemoteRun(actor, active.ID, "Cancelled by the requester.")
		} else {
			_, err = s.RecordAttemptEvent(actor, active.RunnerID, attempt.ID, int64(i+2), "status", phase, strings.Repeat("e", 64))
		}
		if err != nil {
			t.Fatal(err)
		}
		states, err := m.AgentStates(actor)
		if err != nil || len(states) != 1 || states[active.AgentID] != phase {
			t.Fatal("metadata changed active/queued state precedence", states, phase, err)
		}
	}
}
