// Package diskspace defines the free-space floor for new local execution.
// Existing uploads, cancellation, recovery and owner reads remain available.
package diskspace

import "golang.org/x/sys/unix"

const MinimumFree int64 = 2 << 30

func Available(directory string) (int64, error) {
	var disk unix.Statfs_t
	if err := unix.Statfs(directory, &disk); err != nil {
		return 0, err
	}
	return int64(disk.Bavail) * int64(disk.Bsize), nil
}

func Held(directory string) bool {
	free, err := Available(directory)
	return err != nil || free < MinimumFree
}
