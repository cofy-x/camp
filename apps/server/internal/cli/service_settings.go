package cli

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"unicode/utf8"

	"github.com/cofy-x/camp/apps/server/internal/configuration"
)

func readModelOverrides(options serveOptions, getenv func(string) string, cwd string) (configuration.Overrides, error) {
	filename := options.envFile
	if filename == "" {
		filename = getenv("CAMP_ENV_FILE")
	}
	explicitFile := filename != ""
	if filename == "" {
		filename = ".env"
	}
	if !filepath.IsAbs(filename) {
		filename = filepath.Join(cwd, filename)
	}
	values, err := readPrivateEnv(filename, explicitFile)
	if err != nil {
		return configuration.Overrides{}, err
	}
	return configuration.ReadModelOverrides(values, getenv)
}

func readPrivateEnv(filename string, required bool) (map[string]string, error) {
	info, err := os.Stat(filename)
	if !required && errors.Is(err, os.ErrNotExist) {
		return map[string]string{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read private DSH configuration: %w", err)
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("private DSH configuration must be a regular file")
	}
	if runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("private DSH configuration must allow access to its owner only (chmod 600)")
	}
	const maxEnvFile = 1 << 20
	if info.Size() > maxEnvFile {
		return nil, errors.New("private DSH configuration exceeds 1 MiB")
	}
	file, err := os.Open(filename)
	if err != nil {
		return nil, fmt.Errorf("open private DSH configuration: %w", err)
	}
	defer file.Close()
	return parseDSHEnv(io.LimitReader(file, maxEnvFile+1))
}

func parseDSHEnv(input io.Reader) (map[string]string, error) {
	values := map[string]string{}
	scanner := bufio.NewScanner(input)
	scanner.Buffer(make([]byte, 4096), 64<<10)
	lineNumber := 0
	for scanner.Scan() {
		lineNumber++
		line := strings.TrimSpace(scanner.Text())
		if lineNumber == 1 {
			line = strings.TrimPrefix(line, "\ufeff")
		}
		if strings.HasPrefix(line, "export ") || strings.HasPrefix(line, "export\t") {
			line = strings.TrimSpace(line[len("export"):])
		}
		end := 0
		for end < len(line) && ((line[end] >= 'A' && line[end] <= 'Z') || (line[end] >= 'a' && line[end] <= 'z') || line[end] == '_' || (line[end] >= '0' && line[end] <= '9')) {
			end++
		}
		key := line[:end]
		if !configuration.IsModelVariable(key) {
			continue
		}
		remaining := strings.TrimSpace(line[end:])
		if !strings.HasPrefix(remaining, "=") {
			return nil, fmt.Errorf("DSH configuration line %d: %s requires KEY=value syntax", lineNumber, key)
		}
		if _, exists := values[key]; exists {
			return nil, fmt.Errorf("DSH configuration line %d: %s is defined more than once", lineNumber, key)
		}
		value, valid := literalEnvValue(strings.TrimSpace(remaining[1:]))
		if !valid || !utf8.ValidString(value) || strings.ContainsAny(value, "\x00\r\n") {
			return nil, fmt.Errorf("DSH configuration line %d: %s has an invalid single-line value", lineNumber, key)
		}
		values[key] = value
	}
	if scanner.Err() != nil {
		return nil, fmt.Errorf("cannot read DSH configuration near line %d: a line exceeds 64 KiB or the file could not be read", lineNumber+1)
	}
	return values, nil
}

// Values are literal, with single-line quotes and comments after whitespace; escapes, interpolation, and commands are not evaluated.
func literalEnvValue(raw string) (string, bool) {
	if raw == "" {
		return "", true
	}
	if raw[0] == '\'' || raw[0] == '"' {
		end := strings.IndexByte(raw[1:], raw[0])
		if end < 0 {
			return "", false
		}
		end++
		tail := strings.TrimSpace(raw[end+1:])
		if tail != "" && !strings.HasPrefix(tail, "#") {
			return "", false
		}
		return raw[1:end], true
	}
	if raw[0] == '#' {
		return "", true
	}
	for i := 1; i < len(raw); i++ {
		if raw[i] == '#' && (raw[i-1] == ' ' || raw[i-1] == '\t') {
			return strings.TrimSpace(raw[:i]), true
		}
	}
	return raw, true
}
