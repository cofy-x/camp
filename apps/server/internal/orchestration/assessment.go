package orchestration

// ValidAssessment checks the shape of a proposal. PlanAssessment and PlanWork
// evaluate it against current authority and the frozen evidence at commit.
func ValidAssessment(a Assessment) bool {
	if !validText(a.Reason, 4096, false) || !validText(a.Goal, 8192, true) || !validText(a.CompletionCriteria, 8192, true) || !validText(a.WorkItemID, 128, true) || !validText(a.WaitCondition, 8192, true) || !validText(a.Question, 8192, true) || !validText(a.ResumeAt, 64, true) {
		return false
	}
	switch a.Outcome {
	case "execute":
		return a.WorkItemID != "" || validText(a.Goal, 8192, false)
	case "wait":
		return validText(a.WaitCondition, 8192, false) && (a.WorkItemID != "" || validText(a.Goal, 8192, false))
	case "request_judgment":
		return validText(a.Question, 8192, false) && (a.WorkItemID != "" || validText(a.Goal, 8192, false))
	case "complete":
		return a.WorkItemID != ""
	case "ignore":
		return a.Goal == "" && a.WaitCondition == "" && a.Question == "" && a.ResumeAt == ""
	case "unavailable":
		return true
	default:
		return false
	}
}
