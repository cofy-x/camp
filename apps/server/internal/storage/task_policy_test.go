package storage

import (
	"encoding/json"
	"testing"
)

func TestRunReadsHistoricalCoordinationDecisions(t *testing.T) {
	for _, decision := range []string{
		`{"callId":"handoff","kind":"handoff","targetAgentId":"reviewer","instruction":"Review the draft.","artifactPaths":["guide.md"]}`,
		`{"callId":"question","kind":"ask_person","question":"Which title?","options":["A","B"],"artifactPaths":[]}`,
		`{"callId":"finish","kind":"finish","summary":"Ready for human review.","artifactPaths":null}`,
	} {
		run, err := runFromSnapshot(`{"id":"historical","status":"succeeded","intent":` + decision + `}`)
		if err != nil || run.Intent == nil {
			t.Fatal("historical decision could not be read", run, err)
		}
		data, err := json.Marshal(run.Intent)
		if err != nil || string(data) != decision {
			t.Fatalf("historical decision changed: %s -> %s: %v", decision, data, err)
		}
	}
}

func TestCollaborationStatusQueries(t *testing.T) {
	s, actor, _, room, agent, _ := taskFixture(t)
	task := startTask(t, s, actor, room, agent)
	thread := room.ID + ":" + task.ThreadRootID
	subscribeTaskTest(t, s, actor, task, "room", thread)
	for _, tc := range []struct {
		status          string
		open, reconcile bool
	}{
		{"queued", true, true},
		{"running", true, true},
		{"waiting_for_person", true, true},
		{"needs_attention", true, true},
		{"publishing", true, true},
		{"cancelling", true, false},
		{"cancelled", false, false},
		{"interrupted", false, false},
		{"completed", false, false},
	} {
		t.Run(tc.status, func(t *testing.T) {
			if _, err := s.db.Exec("UPDATE collaboration_tasks SET status=?,snapshot=json_set(snapshot,'$.status',?) WHERE id=?", tc.status, tc.status, task.ID); err != nil {
				t.Fatal(err)
			}
			open, err := s.queries().ListOpenTasks(ctx)
			if err != nil || (len(open) != 0) != tc.open {
				t.Fatalf("open tasks %d, want open=%v: %v", len(open), tc.open, err)
			}
			ids, err := s.ListReconcileTaskIDs(ctx)
			if err != nil || (len(ids) != 0) != tc.reconcile {
				t.Fatalf("reconcile tasks %d, want reconcile=%v: %v", len(ids), tc.reconcile, err)
			}
			summaries, _, err := automationTasks(ctx, s.queries(), room.ID, "room", thread, nil)
			if err != nil || len(summaries) != 1 || summaries[0].ReceivesInputs != tc.reconcile {
				t.Fatalf("subscription routing for %s: %+v, %v", tc.status, summaries, err)
			}
			task.Status = tc.status
			if isOpen := !task.Finished(); isOpen != tc.open {
				t.Errorf("task is open=%v, want %v", isOpen, tc.open)
			}
			if canReconcile := !task.StoppingOrFinished(); canReconcile != tc.reconcile {
				t.Errorf("task can reconcile=%v, want %v", canReconcile, tc.reconcile)
			}
		})
	}
}
