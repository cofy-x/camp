package projectenv

import (
	"fmt"
	"strings"
)

type CheckResult struct {
	Name       string `json:"name"`
	Command    string `json:"command"`
	Status     string `json:"status"`
	ExitCode   *int   `json:"exitCode"`
	Output     string `json:"output"`
	StartedAt  string `json:"startedAt"`
	FinishedAt string `json:"finishedAt"`
}

// CheckCommand gives interfaces a truthful command before execution starts.
func CheckCommand(check Check) string {
	if len(check.Arguments) > 0 {
		command := strings.Join(check.Arguments, " ")
		if check.Directory != "" {
			command = "(" + check.Directory + ") " + command
		}
		return command
	}
	if check.Script == "" {
		if check.Directory != "" {
			return fmt.Sprintf("(%s) node --test", check.Directory)
		}
		return "node --test"
	}
	if check.Directory != "" {
		return fmt.Sprintf("(%s) pnpm run %s", check.Directory, check.Script)
	}
	return "pnpm run " + check.Script
}
