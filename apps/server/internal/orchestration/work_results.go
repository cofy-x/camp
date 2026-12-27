package orchestration

// WorkCurrentDecision identifies the pending human response on the matter.
// ID binds a session question to the exact version shown to the user.
type WorkCurrentDecision struct {
	Kind    string   `json:"kind"`
	Text    string   `json:"text"`
	ID      string   `json:"id,omitempty"`
	Options []string `json:"options"`
}

// WorkCheckpoint compares accepted state with recorded activity. Tool calls
// describe attempted operations only. They cannot prove an edit was saved.
type WorkCheckpoint struct {
	Commit       string `json:"commit"`
	AcceptedAt   string `json:"acceptedAt"`
	RunID        string `json:"runId"`
	RunStatus    string `json:"runStatus"`
	EditCalls    int    `json:"editCalls"`
	CommandCalls int    `json:"commandCalls"`
}

// WorkExecution is a read-only view of the finite task that currently explains
// a matter's progress. It grants no authority to answer, resume or publish.
type WorkExecution struct {
	Checkpoint       *WorkCheckpoint   `json:"checkpoint,omitempty"`
	InputFiles       []WorkFileVersion `json:"inputFiles,omitempty"`
	BaselineCommit   string            `json:"baselineCommit,omitempty"`
	TaskID           string            `json:"taskId"`
	Status           string            `json:"status"`
	Revision         int64             `json:"revision"`
	Summary          string            `json:"summary"`
	Error            string            `json:"error"`
	Question         *WorkTaskQuestion `json:"-"`
	CurrentAgentName string            `json:"currentAgentName"`
	ActiveRunID      string            `json:"activeRunId,omitempty"`
	WaitingReason    string            `json:"waitingReason,omitempty"`
	UpdatedAt        string            `json:"updatedAt"`
}

type WorkTaskQuestion struct {
	ID      string   `json:"id"`
	Text    string   `json:"text"`
	Options []string `json:"options"`
	Answer  string   `json:"answer"`
}

// WorkResult pins files to the actual saved task checkpoint or shared version.
// Published means Room publication, independently of human approval/delivery.
type WorkResult struct {
	TaskID       string           `json:"taskId"`
	Summary      string           `json:"summary"`
	ResourceID   string           `json:"resourceId"`
	Commit       string           `json:"commit"`
	Published    bool             `json:"published"`
	Files        []WorkResultFile `json:"files"`
	FilesLimited bool             `json:"filesLimited,omitempty"`
}

type WorkResultFile struct {
	Path   string `json:"path"`
	Status string `json:"status"`
}

// A WorkFileVersion identifies shared Room bytes, independently of any Task.
type WorkFileVersion struct {
	ResourceID string `json:"resourceId"`
	Commit     string `json:"commit"`
	Path       string `json:"path"`
}

type WorkFile struct {
	WorkFileVersion
	AttachedByUserID string `json:"attachedByUserId"`
	AttachedByName   string `json:"attachedByName"`
	CreatedAt        string `json:"createdAt"`
}

type WorkFilePage struct {
	ManualFiles       []WorkFile `json:"manualFiles,omitempty"`
	ManualFilesBefore int64      `json:"manualFilesBefore,omitempty"`
}

type AttachWorkFileInput struct {
	RequestID string          `json:"requestId"`
	Revision  int64           `json:"revision"`
	File      WorkFileVersion `json:"file"`
}
