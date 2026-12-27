package orchestration

// WorkItemState holds the durable facts about a matter across finite execution grants.
type WorkItemState struct {
	ArchivedAt                  string                 `json:"archivedAt,omitempty"`
	RelatedWorkID               string                 `json:"relatedWorkId,omitempty"`
	Schedule                    *WorkSchedule          `json:"schedule,omitempty"`
	Reminder                    *ReminderSeries        `json:"reminder,omitempty"`
	DispatchPaused              bool                   `json:"dispatchPaused,omitempty"`
	ProjectRevision             int64                  `json:"projectRevision,omitempty"`
	QuestionKind                WorkQuestionKind       `json:"questionKind,omitempty"`
	WorkRecovery                *WorkRecovery          `json:"workRecovery,omitempty"`
	RecoveryLimit               string                 `json:"-"`
	ObservedAuthorizationExpiry string                 `json:"-"`
	StopRequested               bool                   `json:"stopRequested,omitempty"`
	CompletionMode              string                 `json:"completionMode"`
	PendingCompletion           *PendingWorkCompletion `json:"pendingCompletion,omitempty"`
	DueAt                       string                 `json:"dueAt,omitempty"`
	ExpiresAt                   string                 `json:"expiresAt"`
	DelegationStartAfter        int64                  `json:"delegationStartAfter,omitempty"`
	DelegationPolicyRevision    int64                  `json:"delegationPolicyRevision,omitempty"`
	Seq                         int64                  `json:"seq"`
	ID                          string                 `json:"id"`
	RoomID                      string                 `json:"roomId"`
	OwnerUserID                 string                 `json:"ownerUserId"`
	PolicyID                    string                 `json:"policyId,omitempty"`
	Goal                        string                 `json:"goal"`
	CompletionCriteria          string                 `json:"completionCriteria"`
	Status                      string                 `json:"status"`
	Revision                    int64                  `json:"revision"`
	ActiveTaskID                string                 `json:"activeTaskId,omitempty"`
	Question                    string                 `json:"question,omitempty"`
	WaitCondition               string                 `json:"waitCondition,omitempty"`
	Budget                      WorkBudget             `json:"budget"`
	Usage                       WorkUsage              `json:"usage"`
	CreatedAt                   string                 `json:"createdAt"`
	UpdatedAt                   string                 `json:"updatedAt"`
}

type WorkCompletionWait string

const (
	WorkWaitForResult   WorkCompletionWait = "work_result"
	WorkWaitForDelivery WorkCompletionWait = "delivery"
)

// WorkItem adds the current view and bounded history returned to readers.
// A mutation receipt freezes this view at the accepted revision.
type WorkItem struct {
	WorkItemState
	WorkFilePage
	CompletionWait  WorkCompletionWait   `json:"completionWait,omitempty"`
	CurrentDecision *WorkCurrentDecision `json:"currentDecision"`
	GitHubDelivery  *GitHubDelivery      `json:"githubDelivery,omitempty"`
	Execution       *WorkExecution       `json:"execution,omitempty"`
	Result          *WorkResult          `json:"result,omitempty"`
	Evidence        []WorkEvidence       `json:"evidence"`
	Decisions       []WorkDecision       `json:"decisions"`
	Tasks           []WorkTask           `json:"tasks"`
	Timers          []WorkTimer          `json:"timers"`
	Actions         []WorkAction         `json:"actions"`
	Watches         []WorkWatch          `json:"watches"`
	HistoryLimited  bool                 `json:"historyLimited,omitempty"`
}

type WorkRecoveryKind string

const (
	WorkRecoveryReviewRule         WorkRecoveryKind = "review_rule"
	WorkRecoveryIncreaseAllowance  WorkRecoveryKind = "increase_allowance"
	WorkRecoveryDailyLimit         WorkRecoveryKind = "daily_limit"
	WorkRecoveryRenewAuthorization WorkRecoveryKind = "renew_authorization"
	WorkRecoveryReviewActivity     WorkRecoveryKind = "review_activity"
	WorkRecoveryReviewExecution    WorkRecoveryKind = "review_execution"
	WorkRecoveryReminder           WorkRecoveryKind = "reminder"
)

// WorkRecovery describes the current operator action. Mutations still use the
// owning Work, policy or execution command with its own revision and authority.
type WorkRecovery struct {
	Kind     WorkRecoveryKind `json:"kind"`
	Message  string           `json:"message"`
	TaskID   string           `json:"taskId,omitempty"`
	SourceID string           `json:"sourceId,omitempty"`
}

// PendingWorkCompletion retains an accepted judgment while external receipts
// settle. Any intervening evidence or decision invalidates this proposal.
type PendingWorkCompletion struct {
	TaskID           string `json:"taskId"`
	Reason           string `json:"reason"`
	EvidenceThrough  int64  `json:"evidenceThrough"`
	DecisionsThrough int64  `json:"decisionsThrough"`
}

type WorkBudget struct {
	MaxEvaluations   int `json:"maxEvaluations"`
	MaxTasks         int `json:"maxTasks"`
	MaxModelRequests int `json:"maxModelRequests"`
	MaxActions       int `json:"maxActions"`
	MaxFollowUps     int `json:"maxFollowUps"`
}

type TokenUsage struct {
	InputTokens         int64 `json:"inputTokens,omitempty"`
	OutputTokens        int64 `json:"outputTokens,omitempty"`
	CacheReadTokens     int64 `json:"cacheReadTokens,omitempty"`
	CacheCreationTokens int64 `json:"cacheCreationTokens,omitempty"`
}

func (u TokenUsage) NonZero() bool {
	return u.InputTokens > 0 || u.OutputTokens > 0 || u.CacheReadTokens > 0 || u.CacheCreationTokens > 0
}

func (u *TokenUsage) Add(delta TokenUsage) {
	if delta.InputTokens > 0 {
		u.InputTokens += delta.InputTokens
	}
	if delta.OutputTokens > 0 {
		u.OutputTokens += delta.OutputTokens
	}
	if delta.CacheReadTokens > 0 {
		u.CacheReadTokens += delta.CacheReadTokens
	}
	if delta.CacheCreationTokens > 0 {
		u.CacheCreationTokens += delta.CacheCreationTokens
	}
}

type WorkUsage struct {
	Evaluations           int   `json:"evaluations"`
	Tasks                 int   `json:"tasks"`
	ModelRequests         int   `json:"modelRequests"`
	ReservedModelRequests int   `json:"reservedModelRequests"`
	Actions               int   `json:"actions"`
	FollowUps             int   `json:"followUps"`
	InputTokens           int64 `json:"inputTokens,omitempty"`
	OutputTokens          int64 `json:"outputTokens,omitempty"`
	CacheReadTokens       int64 `json:"cacheReadTokens,omitempty"`
	CacheCreationTokens   int64 `json:"cacheCreationTokens,omitempty"`
}

type WorkEvidence struct {
	EventID   string `json:"eventId"`
	Kind      string `json:"kind"`
	CreatedAt string `json:"createdAt"`
}

type WorkDecision struct {
	Schedule       *WorkSchedule `json:"schedule,omitempty"`
	PolicyID       string        `json:"policyId,omitempty"`
	ReasonSource   string        `json:"reasonSource,omitempty"`
	Budget         *WorkBudget   `json:"budget,omitempty"`
	ExpiresAt      string        `json:"expiresAt,omitempty"`
	Seq            int64         `json:"seq"`
	ID             string        `json:"id"`
	Kind           string        `json:"kind"`
	Reason         string        `json:"reason"`
	ActorKind      string        `json:"actorKind"`
	ActorID        string        `json:"actorId"`
	EvaluationID   string        `json:"evaluationId,omitempty"`
	PolicyRevision int64         `json:"policyRevision,omitempty"`
	TaskID         string        `json:"taskId,omitempty"`
	EvidenceIDs    []string      `json:"evidenceIds"`
	CreatedAt      string        `json:"createdAt"`
}

type WorkTask struct {
	ID        string `json:"id"`
	Status    string `json:"status"`
	Summary   string `json:"summary"`
	CreatedAt string `json:"createdAt"`
}

type WorkTimer struct {
	ID        string `json:"id"`
	DueAt     string `json:"dueAt"`
	Condition string `json:"condition"`
	Status    string `json:"status"`
	EventID   string `json:"eventId,omitempty"`
}

type WorkWatch struct {
	SourceID  string `json:"sourceId"`
	ThreadKey string `json:"threadKey"`
	Enabled   bool   `json:"enabled"`
}

// WorkAction is a durable intent and receipt projection, not an invitation for
// an Agent to invoke an arbitrary endpoint. Adapters retain dispatch ownership.
type WorkAction struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	Status     string `json:"status"`
	TaskID     string `json:"taskId,omitempty"`
	DeliveryID string `json:"deliveryId,omitempty"`
	Body       string `json:"body"`
	CreatedAt  string `json:"createdAt"`
}

// ReferenceInput identifies immutable evidence. Descriptions and excerpts are
// resolved by the server when the message is admitted.
type ReferenceInput struct {
	Kind       string `json:"kind"`
	MessageID  string `json:"messageId,omitempty"`
	ResourceID string `json:"resourceId,omitempty"`
	Commit     string `json:"commit,omitempty"`
	Path       string `json:"path,omitempty"`
}

type WorkItemInput struct {
	RelatedWorkID       string              `json:"relatedWorkId,omitempty"`
	ReadOnly            bool                `json:"readOnly,omitempty"`
	MaxTurns            int                 `json:"maxTurns,omitempty"`
	GitHubEventID       string              `json:"githubEventId,omitempty"`
	ThreadRootID        string              `json:"threadRootId,omitempty"`
	References          []ReferenceInput    `json:"references,omitempty"`
	ProjectRevision     int64               `json:"projectRevision,omitempty"`
	GitHubDelivery      *GitHubDeliverySpec `json:"githubDelivery,omitempty"`
	CompletionMode      string              `json:"completionMode,omitempty"`
	Start               bool                `json:"start,omitempty"`
	Follow              bool                `json:"follow,omitempty"`
	SourceEventID       string              `json:"sourceEventId,omitempty"`
	MessageID           string              `json:"messageId,omitempty"`
	ParticipantAgentIDs []string            `json:"participantAgentIds,omitempty"`
	FirstAgentID        string              `json:"firstAgentId,omitempty"`
	DueAt               string              `json:"dueAt,omitempty"`
	ExpiresAt           string              `json:"expiresAt,omitempty"`
	PolicyRevision      int64               `json:"policyRevision,omitempty"`
	RequestID           string              `json:"requestId"`
	Goal                string              `json:"goal"`
	CompletionCriteria  string              `json:"completionCriteria"`
	PolicyID            string              `json:"policyId,omitempty"`
	EvidenceIDs         []string            `json:"evidenceIds"`
	Budget              WorkBudget          `json:"budget"`
}

type WorkItemOperation struct {
	Schedule *ScheduleRequest `json:"schedule,omitempty"`
	Repeat   string           `json:"repeat,omitempty"`
	TimeZone string           `json:"timeZone,omitempty"`
	// nil means the attachments were never reviewed. An empty selection
	// explicitly authorizes starting with the shared files alone.
	InputFiles          *[]WorkFileVersion `json:"inputFiles,omitempty"`
	BaselineCommit      string             `json:"baselineCommit,omitempty"`
	DeliveryRevision    int64              `json:"deliveryRevision,omitempty"`
	CompletionMode      string             `json:"completionMode,omitempty"`
	CompletionCriteria  string             `json:"completionCriteria,omitempty"`
	Comment             string             `json:"comment,omitempty"`
	Content             string             `json:"content,omitempty"`
	QuestionID          string             `json:"questionId,omitempty"`
	ExpiresAt           string             `json:"expiresAt,omitempty"`
	PolicyID            string             `json:"policyId,omitempty"`
	PolicyRevision      int64              `json:"policyRevision,omitempty"`
	Follow              bool               `json:"follow,omitempty"`
	SourceEventID       string             `json:"sourceEventId,omitempty"`
	MessageID           string             `json:"messageId,omitempty"`
	Budget              *WorkBudget        `json:"budget,omitempty"`
	RequestID           string             `json:"requestId"`
	Revision            int64              `json:"revision"`
	Kind                string             `json:"-"`
	EvidenceIDs         []string           `json:"evidenceIds,omitempty"`
	WaitCondition       string             `json:"waitCondition,omitempty"`
	ResumeAt            string             `json:"resumeAt,omitempty"`
	Question            string             `json:"question,omitempty"`
	SourceID            string             `json:"sourceId,omitempty"`
	ThreadKey           string             `json:"threadKey,omitempty"`
	ParticipantAgentIDs []string           `json:"participantAgentIds,omitempty"`
	FirstAgentID        string             `json:"firstAgentId,omitempty"`
}

type WorkItemSummary struct {
	QuestionKind       WorkQuestionKind `json:"questionKind,omitempty"`
	CompletionMode     string           `json:"completionMode,omitempty"`
	DueAt              string           `json:"dueAt,omitempty"`
	ExpiresAt          string           `json:"expiresAt,omitempty"`
	Frontier           string           `json:"frontier,omitempty"`
	RecentTasks        []WorkTask       `json:"recentTasks,omitempty"`
	RecentDecisions    []WorkDecision   `json:"recentDecisions,omitempty"`
	ContextLimited     bool             `json:"contextLimited,omitempty"`
	Actions            []WorkAction     `json:"actions,omitempty"`
	ActionsLimited     bool             `json:"actionsLimited,omitempty"`
	ID                 string           `json:"id"`
	Goal               string           `json:"goal"`
	CompletionCriteria string           `json:"completionCriteria"`
	Status             string           `json:"status"`
	Revision           int64            `json:"revision"`
	ActiveTaskID       string           `json:"activeTaskId,omitempty"`
	WaitCondition      string           `json:"waitCondition,omitempty"`
	Question           string           `json:"question,omitempty"`
	Budget             WorkBudget       `json:"budget"`
	Usage              WorkUsage        `json:"usage"`
}

// Defaults are an advisory, server-owned finite proposal. Only an explicit
// create/start/delegate command establishes authority and freezes current facts.
type WorkItemDefaults struct {
	Project             *ProjectSettings       `json:"project,omitempty"`
	Budget              WorkBudget             `json:"budget"`
	ExpiresAt           string                 `json:"expiresAt"`
	ParticipantAgentIDs []string               `json:"participantAgentIds"`
	FirstAgentID        string                 `json:"firstAgentId"`
	Execution           WorkExecutionAllowance `json:"execution"`
}
type WorkExecutionAllowance struct {
	MaxTurns         int `json:"maxTurns"`
	MaxModelRequests int `json:"maxModelRequests"`
}

// Completion confirmation is a typed human decision, distinct from an answer
// that supplies context under an existing execution grant.
type WorkQuestionKind string

const (
	WorkQuestionJudgment   WorkQuestionKind = "judgment"
	WorkQuestionCompletion WorkQuestionKind = "completion"
)
