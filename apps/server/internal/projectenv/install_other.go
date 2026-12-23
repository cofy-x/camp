//go:build !darwin

package projectenv

import (
	"context"
	"github.com/cofy-x/camp/apps/server/internal/execution"
)

func runInstall(ctx context.Context, options Options, project, store string) (int, error) {
	cmd, err := execution.InstallCommand(execution.InstallConfig{NodePath: options.NodePath, PnpmPath: options.PnpmPath, ProjectDir: project, CacheDir: store}, options.Lock)
	if err != nil {
		return -1, err
	}
	return execution.RunInstall(ctx, cmd, func(line string) error { return emit(options, line) })
}
