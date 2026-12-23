package execution

// Config contains only the inputs needed to construct an isolated process.
type Config struct {
	RuntimeDir, NodePath, APIKey, BaseURL string
	StateDir                              string
	// CAFile is a private, explicit trust bundle for the Camp model proxy.
	// It is exposed only to DSH, never to model tools or the workspace.
	CAFile                                  string
	ToolEndpoint, ToolToken                 string
	CoordinationEndpoint, CoordinationToken string
	// Native job paths are used only by the Darwin process adapter.
	HelperPath, JobRoot, Cwd string
	TimeoutMS                int64
}

// InstallConfig only applies to locked dependency preparation.
type InstallConfig struct {
	NodePath, PnpmPath, ProjectDir, CacheDir string
}
