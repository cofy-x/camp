package orchestration

import (
	"strings"
	"unicode/utf8"
)

func validText(s string, max int, empty bool) bool {
	return utf8.ValidString(s) && len(s) <= max && !strings.ContainsRune(s, 0) && (empty || strings.TrimSpace(s) != "")
}
