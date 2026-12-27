package orchestration

import (
	"slices"
	"strings"
	"unicode"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// IntakeRoute distinguishes an immutable original, delivery to existing
// subscriptions and the one command that can answer a pending task question.
type IntakeRoute uint8

const (
	RetainOriginal IntakeRoute = iota
	DeliverContext
	AnswerTaskQuestion
)

type IntakePlan struct {
	Reply          TaskReply
	Route          IntakeRoute
	Status, Reason string
}

func IsAnswerCommand(content string) bool {
	fields := strings.Fields(content)
	return len(fields) >= 2 && fields[0] == "/camp" && fields[1] == "answer"
}

func (p Policy) allowsSender(e SourceEvent) bool {
	return e.ActorKind == "user" && slices.Contains(p.AllowedActorIDs, e.ActorID)
}

// The prefix controls admission of new Room requests. Followed replies are
// still context for their own conversation, never a second top-level request.
func (p Policy) matchesStart(e SourceEvent) bool {
	return p.RoomPostPrefix == "" || (e.SourceID == "room" && e.MessageID != "" &&
		e.ThreadKey == e.RoomID+":"+e.MessageID && strings.HasPrefix(e.Content, p.RoomPostPrefix))
}

// AdmitsAssessment is checked again at claim. A targeted fact is authenticated
// by its immutable Work relation and current delegation in the transaction.
func (p Policy) AdmitsAssessment(e SourceEvent) bool {
	if !p.Enabled || p.RoomID != e.RoomID || e.Seq <= p.StartAfter {
		return false
	}
	if e.WorkItemID != "" {
		return p.Mode == "auto"
	}
	return p.SourceID == e.SourceID && p.allowsSender(e) && p.matchesStart(e)
}

func PlanAutomationIntake(e SourceEvent, eligible bool, p Policy) IntakePlan {
	if !eligible {
		return IntakePlan{Route: RetainOriginal, Status: "ignored", Reason: e.Reason}
	}
	if e.SourceID == "room" && e.Reason == "explicit_run" {
		return IntakePlan{Route: DeliverContext, Status: "accepted", Reason: e.Reason}
	}
	if e.SourceID != "room" && IsAnswerCommand(e.Content) {
		// Invalid or unauthorized commands never become general task input.
		plan := IntakePlan{Route: RetainOriginal, Status: "ignored", Reason: "answer_unavailable"}
		if !p.AdmitsAssessment(e) || p.Mode != "auto" || !p.AllowAnswers || e.Kind != "issue_comment.created" || e.WorkItemID != "" {
			return plan
		}
		fields := strings.Fields(e.Content)
		if len(fields) < 4 {
			return plan
		}
		// Only strip the command prefix. Keep authored spacing and line breaks.
		answer := strings.TrimSpace(e.Content)
		for range 3 {
			answer = strings.TrimLeftFunc(answer[strings.IndexFunc(answer, unicode.IsSpace):], unicode.IsSpace)
		}
		if !validText(answer, TaskTextLimit, false) {
			return plan
		}
		plan.Route = AnswerTaskQuestion
		plan.Reply = TaskReply{Source: ExternalReply, QuestionID: fields[2], Content: answer, SourceEventID: e.ID, ExternalActorID: e.ActorID}
		return plan
	}
	if !p.Enabled || p.RoomID != e.RoomID || p.SourceID != e.SourceID || e.Seq <= p.StartAfter {
		return IntakePlan{Route: DeliverContext, Status: "context", Reason: "no_enabled_policy"}
	}
	if !p.allowsSender(e) {
		return IntakePlan{Route: DeliverContext, Status: "context", Reason: "sender_not_allowed"}
	}
	if !p.matchesStart(e) {
		return IntakePlan{Route: DeliverContext, Status: "context", Reason: "outside_trigger"}
	}
	return IntakePlan{Route: DeliverContext, Status: "pending", Reason: ""}
}

// Normalize before hashing the command. Resolve a receipt before validating a
// fresh policy against the current source, user, participants and routes.
func (in PolicyInput) Normalized() PolicyInput {
	in.Rules = strings.TrimSpace(in.Rules)
	in.RoomPostPrefix = strings.TrimSpace(in.RoomPostPrefix)
	if in.MaxTurns == 0 {
		in.MaxTurns = 6
	}
	if in.MaxModelRequests == 0 {
		in.MaxModelRequests = 24
	}
	return in
}

func validParticipants(ids []string) bool {
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if !validText(id, 128, false) || seen[id] {
			return false
		}
		seen[id] = true
	}
	return len(ids) <= 8
}

func (p Policy) HasValidParticipants() bool {
	return validParticipants(p.ParticipantAgentIDs) && slices.Contains(p.ParticipantAgentIDs, p.FirstAgentID)
}

// Update applies the editable fields without changing private credentials or
// the source identity. The caller supplies the current revision and frontier.
func (in PolicyInput) Update(p Policy, owner string) (Policy, error) {
	if in.Revision != p.Revision {
		return Policy{}, rejection.New("revision_conflict", "The automation policy changed. Reload it before saving.")
	}
	if in.ItemBudget != nil {
		if err := in.ItemBudget.Validate(); err != nil {
			return Policy{}, err
		}
	}
	switch {
	case in.Mode != "observe" && in.Mode != "auto":
		return Policy{}, rejection.New("invalid_source", "Choose observation or automatic execution.")
	case in.RoomPostPrefix != "" && (p.SourceID != "room" || !validText(in.RoomPostPrefix, 64, false) || strings.ContainsAny(in.RoomPostPrefix, "\n\r")):
		return Policy{}, rejection.New("invalid_source", "Use a Room post prefix of at most 64 bytes on one line.")
	case !validText(in.Rules, 8192, true) || len(in.AllowedActorIDs) > 128 || len(in.ParticipantAgentIDs) > 8:
		return Policy{}, rejection.New("invalid_source", "The automation policy exceeds its limits.")
	case in.Enabled && !slices.Contains(in.ParticipantAgentIDs, in.FirstAgentID):
		return Policy{}, rejection.New("invalid_agent", "Choose the first Agent from the approved participants.")
	case !validParticipants(in.ParticipantAgentIDs):
		return Policy{}, rejection.New("invalid_source", "Choose up to eight distinct collaboration participants.")
	case in.MaxTurns < 1 || in.MaxTurns > 24 || in.MaxModelRequests < 1 || in.MaxModelRequests > 96 || in.DailyEvaluations < 0 || in.DailyEvaluations > 1000 || in.DailyTasks < 0 || in.DailyTasks > 100:
		return Policy{}, rejection.New("invalid_source", "Use finite automation and execution limits.")
	case in.Enabled && (in.Rules == "" || len(in.AllowedActorIDs) == 0 || len(in.ParticipantAgentIDs) == 0 || in.DailyEvaluations < 1 || in.DailyTasks < 1):
		return Policy{}, rejection.New("invalid_source", "Enabled policies need rules, allowed senders, participants and daily limits.")
	}
	for _, id := range in.AllowedActorIDs {
		if !validText(id, 256, false) {
			return Policy{}, rejection.New("invalid_source", "Use bounded, nonempty allowed sender IDs.")
		}
	}
	p.Revision++
	p.OwnerUserID = owner
	p.Enabled, p.Mode, p.Rules = in.Enabled, in.Mode, in.Rules
	p.RoomPostPrefix = in.RoomPostPrefix
	p.AllowedActorIDs = slices.Clone(in.AllowedActorIDs)
	p.ParticipantAgentIDs = slices.Clone(in.ParticipantAgentIDs)
	p.FirstAgentID = in.FirstAgentID
	p.MaxTurns, p.MaxModelRequests = in.MaxTurns, in.MaxModelRequests
	p.ItemBudget = WorkBudget{}.WithDefaults()
	if in.ItemBudget != nil {
		p.ItemBudget = *in.ItemBudget
	}
	p.DailyEvaluations, p.DailyTasks = in.DailyEvaluations, in.DailyTasks
	p.AllowAnswers, p.AllowComments = in.AllowAnswers, in.AllowComments
	return p, nil
}
