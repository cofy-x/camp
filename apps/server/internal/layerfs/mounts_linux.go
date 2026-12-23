package layerfs

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"golang.org/x/sys/unix"
)

var workspacePattern = regexp.MustCompile(`^w-[a-f0-9]{40}$`)

func checkMount(target string) error {
	var stat unix.Statfs_t
	if err := unix.Statfs(target, &stat); err != nil {
		return fmt.Errorf("Check LayerFS mount propagation: %w", err)
	}
	if stat.Type != unix.FUSE_SUPER_MAGIC {
		return errors.New("Docker did not propagate the LayerFS FUSE mount")
	}
	return nil
}

// Killing storage can leave a disconnected FUSE mount. Never walk a dead
// mount or unmount an unrelated filesystem under this private directory.
func clearMounts(root string) error {
	info, err := os.Lstat(root)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil || !info.IsDir() {
		return errors.New("Invalid LayerFS mount parent")
	}
	file, err := os.Open("/proc/self/mountinfo")
	if err != nil {
		return err
	}
	defer file.Close()
	unescape := strings.NewReplacer(`\040`, " ", `\011`, "\t", `\012`, "\n", `\134`, `\`)
	scan := bufio.NewScanner(file)
	for scan.Scan() {
		line := scan.Text()
		fields := strings.Fields(line)
		if len(fields) < 7 {
			return errors.New("Invalid mount inventory")
		}
		target := unescape.Replace(fields[4])
		if target != root && !strings.HasPrefix(target, root+"/") {
			continue
		}
		if filepath.Dir(target) != root || !workspacePattern.MatchString(filepath.Base(target)) || !strings.Contains(line, " - fuse layerfs ") {
			return errors.New("Unexpected mount under the LayerFS project")
		}
		if err := unix.Unmount(target, unix.UMOUNT_NOFOLLOW); err != nil {
			return err
		}
	}
	if err := scan.Err(); err != nil {
		return err
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if !entry.IsDir() || !workspacePattern.MatchString(entry.Name()) {
			return errors.New("Unexpected LayerFS mount directory")
		}
		if err := os.Remove(filepath.Join(root, entry.Name())); err != nil {
			return err
		}
	}
	return os.Remove(root)
}
