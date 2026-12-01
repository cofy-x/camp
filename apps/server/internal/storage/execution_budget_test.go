package storage

import (
	"encoding/json"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func TestHistoricalExecutionBudgetForTaskAndEvaluation(t *testing.T) {
	const fields = `{"model":"retained-model","runtimeKey":"retained-revision","maxTokens":3210,"maxSteps":7,"timeoutSeconds":135}`
	var task CollaborationTask
	var candidate orchestration.Candidate
	body := []byte(`{"budget":` + fields + "}")
	for _, target := range []any{&task, &candidate} {
		if err := json.Unmarshal(body, target); err != nil {
			t.Fatal(err)
		}
	}
	for _, budget := range []any{task.Budget, candidate.Budget} {
		encoded, err := json.Marshal(budget)
		if err != nil || string(encoded) != fields {
			t.Fatalf("historical execution budget changed: %s %v", encoded, err)
		}
	}
}

func TestRunnerRoutingPolicyRetainsMessageReceiptIdentity(t *testing.T) {
	input := SendMessageInput{RequestID: "original", Content: "Saved request"}
	_, before, err := normalizedSend(input)
	if err != nil {
		t.Fatal(err)
	}
	input.RequireRunner = true
	_, after, err := normalizedSend(input)
	if err != nil || before != after {
		t.Fatal("server routing policy changed the receipt fingerprint", err)
	}
}
