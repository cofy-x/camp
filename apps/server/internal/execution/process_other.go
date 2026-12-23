//go:build !linux && !darwin

package execution

import (
	"context"
	"fmt"
	"os"
	"os/exec"
)

func Command(Config, string, *os.File) (*exec.Cmd, error) {
	return nil, fmt.Errorf("Task execution currently requires Linux and Bubblewrap")
}
func InstallCommand(InstallConfig, *os.File) (*exec.Cmd, error) {
	return nil, fmt.Errorf("Project environments currently require Linux and Bubblewrap")
}
func Available(context.Context, string, *os.File) error {
	return fmt.Errorf("Task execution currently requires Linux and Bubblewrap")
}
