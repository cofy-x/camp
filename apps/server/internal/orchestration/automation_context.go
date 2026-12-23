package orchestration

import (
	"encoding/json"
	"slices"
)

type AssessmentEnvelope struct {
	JSON          []byte
	BlockedReason string
	Unavailable   Assessment
}

// Oversized context is an unavailable assessment, never a shortened model
// request. Retain bounded references and whole task summaries for its audit view.
func FreezeAssessment(c Candidate, relatedLimit bool) (AssessmentEnvelope, error) {
	if !relatedLimit {
		data, err := json.Marshal(c)
		if err != nil {
			return AssessmentEnvelope{}, err
		}
		if len(data) <= AssessmentContextBytes {
			return AssessmentEnvelope{JSON: data}, nil
		}
	}
	blocked := AssessmentEnvelope{BlockedReason: "assessment_context_limit", Unavailable: Assessment{Outcome: "unavailable", Reason: "The frozen assessment context exceeds its bounded input limit. No model request was sent. The source originals remain available."}}
	if relatedLimit {
		blocked.BlockedReason = "assessment_related_work_limit"
		blocked.Unavailable.Reason = "Too many related matters for one bounded assessment. No model request was sent. Evidence links remain available in Work Item history."
	}
	originalTasks := c.Tasks
	c.ContextLimited, c.TotalTaskCount = true, len(originalTasks)
	c.Events = slices.Clone(c.Events)
	c.Memories = nil
	c.WorkItems = slices.Clone(c.WorkItems)
	for i := range c.WorkItems {
		c.WorkItems[i].Goal = ""
		c.WorkItems[i].CompletionCriteria = ""
		c.WorkItems[i].WaitCondition = ""
		c.WorkItems[i].Question = ""
		if len(c.WorkItems[i].Actions) > 0 {
			c.WorkItems[i].ActionsLimited = true
		}
		c.WorkItems[i].Actions = nil
		c.WorkItems[i].RecentTasks = nil
		c.WorkItems[i].RecentDecisions = nil
		c.WorkItems[i].ContextLimited = true
	}
	for index := range c.Events {
		c.Events[index].Content = ""
	}
	c.Tasks = []TaskSummary{}
	raw, err := json.Marshal(c)
	if err != nil {
		return AssessmentEnvelope{}, err
	}
	if len(raw) > AssessmentContextBytes {
		blocked.BlockedReason = "assessment_reference_limit"
		blocked.Unavailable.Reason = "The policy and reference metadata exceed the bounded assessment envelope. No model request was sent."
		return blocked, nil
	}
	for _, task := range originalTasks {
		c.Tasks = append(c.Tasks, task)
		next, err := json.Marshal(c)
		if err != nil {
			return AssessmentEnvelope{}, err
		}
		if len(next) > AssessmentContextBytes {
			c.Tasks = c.Tasks[:len(c.Tasks)-1]
			break
		}
		raw = next
	}
	blocked.JSON = raw
	return blocked, nil
}
