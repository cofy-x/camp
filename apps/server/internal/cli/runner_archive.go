package cli

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"

	"github.com/cofy-x/camp/apps/server/internal/daemon"
)

func runRunnerArchive(ctx context.Context, args []string, out io.Writer) error {
	flags := flag.NewFlagSet("archive", flag.ContinueOnError)
	flags.SetOutput(out)
	path := flags.String("data-dir", "", "private Runner directory")
	apply := flags.Bool("apply", false, "compress confirmed native sessions")
	restore := flags.Bool("restore", false, "restore archived sessions")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 || (*apply && *restore) {
		return errors.New("Use archive alone for a preview, --apply to compress or --restore to restore")
	}
	dir, err := runnerConfigDirectory(*path)
	if err != nil {
		return err
	}
	stats, err := daemon.ArchiveSessions(ctx, dir, *apply || *restore, *restore)
	mode := "Preview only"
	if *apply {
		mode = "Archived"
	}
	if *restore {
		mode = "Restored"
	}
	if _, writeErr := fmt.Fprintf(out, "%s · %d session logs · %d → %d bytes · %d skipped\n", mode, stats.Files, stats.Before, stats.After, stats.Skipped); writeErr != nil {
		return writeErr
	}
	return err
}
