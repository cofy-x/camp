package storage

import (
	"encoding/json"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

type TaskParticipant struct {
	Agent      Agent  `json:"agent"`
	RunnerID   string `json:"runnerId"`
	RunnerName string `json:"runnerName"`
}
type TaskInput struct {
	Seq             int64  `json:"seq,omitempty"`
	ID              string `json:"id"`
	MessageID       string `json:"messageId,omitempty"`
	SourceEventID   string `json:"sourceEventId,omitempty"`
	PartIndex       int    `json:"partIndex,omitempty"`
	AuthorKind      string `json:"authorKind,omitempty"`
	ExternalActorID string `json:"externalActorId,omitempty"`
	AuthorUserID    string `json:"authorUserId"`
	AuthorName      string `json:"authorName"`
	Content         string `json:"content"`
	CreatedAt       string `json:"createdAt"`
}

// CollaborationTask owns its draft, execution fence, explicit inputs and finite
// authorization. Shared-resource publication is a separate durable transition.
type CollaborationTask struct {
	orchestration.TaskState
	WorkItemID                 string            `json:"workItemId,omitempty"`
	WorkItemCompletionCriteria string            `json:"workItemCompletionCriteria,omitempty"`
	ID                         string            `json:"id"`
	RoomID                     string            `json:"roomId"`
	ThreadRootID               string            `json:"threadRootId"`
	OriginMessageID            string            `json:"originMessageId"`
	SourceEventID              string            `json:"sourceEventId,omitempty"`
	AutomationSourceEventID    string            `json:"automationSourceEventId,omitempty"`
	AutomationPolicyID         string            `json:"automationPolicyId,omitempty"`
	AutomationPolicyRevision   int64             `json:"automationPolicyRevision,omitempty"`
	AutomationScope            string            `json:"automationScope,omitempty"`
	ResourceID                 string            `json:"resourceId"`
	RequestedByUserID          string            `json:"requestedByUserId"`
	Goal                       string            `json:"goal"`
	Participants               []TaskParticipant `json:"participants"`
	Inputs                     []TaskInput       `json:"inputs,omitempty"`
	Environment                json.RawMessage   `json:"environment"`
	References                 []Reference       `json:"references"`
	CreatedAt                  string            `json:"createdAt"`
	UpdatedAt                  string            `json:"updatedAt"`
}

type CreateTaskInput struct {
	RequestID           string           `json:"requestId"`
	SourceEventID       string           `json:"sourceEventId,omitempty"`
	Goal                string           `json:"goal"`
	ParticipantAgentIDs []string         `json:"participantAgentIds"`
	FirstAgentID        string           `json:"firstAgentId"`
	ThreadRootID        string           `json:"threadRootId"`
	References          []ReferenceInput `json:"references"`
}
