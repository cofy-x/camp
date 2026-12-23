package remoteruns

import (
	"slices"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
)

// coordinationIntent converts the wire decision without retaining mutable
// slices owned by the decoded Runner result. The task domain owns business validation.
func coordinationIntent(intent *p.CoordinationIntent) *orchestration.CoordinationIntent {
	if intent == nil {
		return nil
	}
	out := &orchestration.CoordinationIntent{
		CallID: intent.CallID, Kind: intent.Kind,
		TargetAgentID: intent.TargetAgentID, Instruction: intent.Instruction,
		Question: intent.Question, Options: slices.Clone(intent.Options),
		Summary: intent.Summary, ArtifactPaths: slices.Clone(intent.ArtifactPaths),
	}
	if intent.WorkItemCompletion != nil {
		out.WorkItemCompletion = &orchestration.WorkItemCompletion{CriteriaMet: intent.WorkItemCompletion.CriteriaMet, Reason: intent.WorkItemCompletion.Reason}
	}
	return out
}
