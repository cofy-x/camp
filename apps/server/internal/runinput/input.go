// Package runinput prepares bounded model context and immutable file references
// for Runner execution.
package runinput

import (
	"context"

	"github.com/cofy-x/camp/apps/server/internal/storage"
)

// ConversationReader supplies visible history without execution capabilities.
type ConversationReader interface {
	GetMessage(context.Context, string) (storage.Message, error)
	TaskContextMessages(context.Context, string, string, int64, int64, string, int64) ([]storage.Message, error)
	ContextMessages(context.Context, string, string, int64, int64) ([]storage.Message, error)
	ListAgents(context.Context) ([]storage.Agent, error)
}

// FileReader reads an exact immutable version; it cannot publish working files.
type FileReader interface {
	ReadFile(context.Context, string, string, string) ([]byte, error)
}
