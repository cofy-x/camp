// Package dsh adapts the public DSH protocol independently of Camp business state.
package dsh

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/execution"
)

type Config struct {
	Model           string
	ReasoningEffort string
	MaxTokens       int
	MaxSteps        int
	Resume          bool
	Cwd             string
}

type Event struct {
	Type string
	Text string
}

type rpcFrame struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      int             `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

type frameResult struct {
	frame rpcFrame
	err   error
}

const refusedRequestMessage = "The model provider refused this request."

type rpcClient struct {
	ctx        context.Context
	cfg        Config
	session    string
	in         io.WriteCloser
	enc        *json.Encoder
	frames     chan frameResult
	emitMu     sync.Mutex
	emit       func(Event) error
	steps      int
	turnReason string
	requestID  int
}

func (r *rpcClient) emitEvent(ev Event) error {
	r.emitMu.Lock()
	defer r.emitMu.Unlock()
	return r.emit(ev)
}

func (r *rpcClient) startReaders(readCtx context.Context, cmd *exec.Cmd, out, stderr io.Reader, stderrErr *error) *sync.WaitGroup {
	var readers sync.WaitGroup
	readers.Add(2)
	go func() {
		defer readers.Done()
		defer close(r.frames)
		s := bufio.NewScanner(out)
		s.Buffer(make([]byte, 4096), 2<<20)
		for s.Scan() {
			if readCtx.Err() != nil {
				continue
			}
			var f rpcFrame
			err := json.Unmarshal(s.Bytes(), &f)
			if err == nil && f.JSONRPC != "2.0" {
				err = fmt.Errorf("Invalid JSON-RPC version")
			}
			select {
			case r.frames <- frameResult{f, err}:
			case <-readCtx.Done():
				continue
			}
		}
		err := s.Err()
		if err == nil {
			err = io.EOF
		}
		select {
		case r.frames <- frameResult{err: err}:
		case <-readCtx.Done():
		}
	}()
	go func() {
		defer readers.Done()
		s := bufio.NewScanner(stderr)
		s.Buffer(make([]byte, 4096), 256<<10)
		for s.Scan() {
			if err := r.emitEvent(Event{Type: "output", Text: "[DSH] " + s.Text() + "\n"}); err != nil {
				*stderrErr = err
				_ = cmd.Process.Kill()
				return
			}
		}
		if err := s.Err(); err != nil {
			*stderrErr = err
			_ = cmd.Process.Kill()
		}
	}()
	return &readers
}

func (r *rpcClient) send(method string, params any) (json.RawMessage, error) {
	r.requestID++
	phase := r.ctx
	var cancel context.CancelFunc
	if method != "session/wait" {
		phase, cancel = context.WithTimeout(r.ctx, 15*time.Second)
		defer cancel()
	}
	// The deadline also interrupts pipe writes if the runtime stops reading.
	stopClose := context.AfterFunc(phase, func() { _ = r.in.Close() })
	defer stopClose()
	if err := r.enc.Encode(map[string]any{"jsonrpc": "2.0", "id": r.requestID, "method": method, "params": params}); err != nil {
		return nil, err
	}
	for {
		select {
		case <-phase.Done():
			return nil, fmt.Errorf("%s: %w", method, phase.Err())
		case item, open := <-r.frames:
			if !open {
				return nil, fmt.Errorf("DSH closed before %s completed", method)
			}
			if item.err != nil {
				return nil, fmt.Errorf("DSH communication failed during %s: %w", method, item.err)
			}
			f := item.frame
			if f.ID == r.requestID && f.Method == "" {
				if f.Error != nil {
					return nil, fmt.Errorf("%s: %s", method, f.Error.Message)
				}
				if len(f.Result) == 0 {
					return nil, fmt.Errorf("DSH returned no result for %s", method)
				}
				return f.Result, nil
			}
			if f.ID != 0 {
				return nil, fmt.Errorf("Unexpected DSH protocol request or response")
			}
			if f.Method != "session.event" {
				continue
			}
			if err := r.handleSessionEvent(f.Params); err != nil {
				return nil, err
			}
		}
	}
}

func (r *rpcClient) handleSessionEvent(params json.RawMessage) error {
	var p struct {
		SessionID string `json:"sessionId"`
		Event     struct {
			Type string          `json:"type"`
			Data json.RawMessage `json:"data"`
		} `json:"event"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return fmt.Errorf("Invalid DSH event format")
	}
	if p.SessionID != r.session {
		return nil
	}
	switch p.Event.Type {
	case "step/start":
		r.steps++
		if err := r.emitEvent(Event{Type: "model", Text: fmt.Sprintf("[DSH] Model step %d\n", r.steps)}); err != nil {
			return err
		}
		if r.steps > r.cfg.MaxSteps {
			return fmt.Errorf("The observed model step limit (%d) was exceeded; the next request may already have started", r.cfg.MaxSteps)
		}
	case "turn/end":
		var data struct {
			Reason struct {
				Kind  string `json:"kind"`
				Error struct {
					Code    string `json:"code"`
					Message string `json:"message"`
				} `json:"error"`
			} `json:"reason"`
		}
		if err := json.Unmarshal(p.Event.Data, &data); err != nil {
			return fmt.Errorf("Invalid DSH completion event format")
		}
		r.turnReason = data.Reason.Kind
		// Preserve the known admission denial without exposing arbitrary
		// provider errors in the business-state summary.
		detail := string(p.Event.Data)
		if r.turnReason == "error" {
			switch {
			case data.Reason.Error.Code == "CONTENT_REFUSED":
				r.turnReason = "provider-refused"
				detail = refusedRequestMessage
			case data.Reason.Error.Code == "task_budget_exhausted" || data.Reason.Error.Message == "The collaboration model request allowance is exhausted. Add an explicit allowance before continuing.":
				r.turnReason = "model-request-allowance-exhausted"
			}
		}
		return r.emitEvent(Event{Type: "completion", Text: "[DSH] Turn ended: " + detail + "\n"})
	case "assistant/message":
		text, err := assistantText(p.Event.Data)
		if err != nil {
			return err
		}
		if text != "" {
			return r.emitEvent(Event{Type: "assistant", Text: text + "\n"})
		}
	case "tool/call", "tool/result":
		kind := "tool_call"
		if p.Event.Type == "tool/result" {
			kind = "tool_result"
		}
		return r.emitEvent(Event{Type: kind, Text: eventText(p.Event.Data) + "\n"})
	}
	return nil
}

func (r *rpcClient) runSession(prompt string) error {
	cwd := r.cfg.Cwd
	if cwd == "" {
		cwd = "/workspace"
	}
	initialize := map[string]any{"cwd": cwd, "provider": "deepseek-official", "model": r.cfg.Model, "maxTokens": r.cfg.MaxTokens}
	if r.cfg.ReasoningEffort != "" {
		initialize["reasoningEffort"] = r.cfg.ReasoningEffort
	}
	result, err := r.send("initialize", initialize)
	if err != nil {
		return err
	}
	var identity struct {
		ServerInfo struct {
			Name string `json:"name"`
		} `json:"serverInfo"`
	}
	if json.Unmarshal(result, &identity) != nil || identity.ServerInfo.Name != "deepseek-harness-sdk-runtime" {
		return fmt.Errorf("Unexpected DSH runtime identity")
	}
	if r.cfg.Resume {
		if _, err := r.send("session/resume", map[string]string{"sessionId": r.session}); err != nil {
			return err
		}
	}
	result, err = r.send("session/prompt", map[string]any{"sessionId": r.session, "contentBlocks": []map[string]string{{"type": "text", "text": prompt}}})
	if err != nil {
		return err
	}
	var receipt struct {
		MessageID string `json:"messageId"`
	}
	if json.Unmarshal(result, &receipt) != nil || receipt.MessageID == "" {
		return fmt.Errorf("DSH returned no submission receipt")
	}
	if _, err := r.send("session/wait", map[string]string{"sessionId": r.session}); err != nil {
		return err
	}
	if r.turnReason != "completed" {
		switch r.turnReason {
		case "model-request-allowance-exhausted":
			return fmt.Errorf("The collaboration model request allowance is exhausted. Saved work is retained; add an explicit allowance before continuing.")
		case "provider-refused":
			return errors.New(refusedRequestMessage)
		}
		return fmt.Errorf("DSH turn did not complete: %s", r.turnReason)
	}
	_, err = r.send("shutdown", nil)
	return err
}

// Run uses the public stdio protocol and requires a completed turn, wait response, and successful process exit.
func Run(ctx context.Context, cmd *exec.Cmd, c Config, session, prompt string, emit func(Event) error) (int, error) {
	if err := ctx.Err(); err != nil {
		return -1, err
	}
	in, err := cmd.StdinPipe()
	if err != nil {
		return -1, err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return -1, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return -1, err
	}
	if err := cmd.Start(); err != nil {
		return -1, err
	}
	client := &rpcClient{
		ctx:     ctx,
		cfg:     c,
		session: session,
		in:      in,
		enc:     json.NewEncoder(in),
		frames:  make(chan frameResult, 16),
		emit:    emit,
	}
	readCtx, cancelRead := context.WithCancel(context.Background())
	defer cancelRead()
	var stderrErr error
	readers := client.startReaders(readCtx, cmd, out, stderr, &stderrErr)
	// Drain output before reaping the process; early termination closes input, then stops the namespace after a grace period.
	exited := make(chan error, 1)
	go func() { readers.Wait(); exited <- cmd.Wait() }()
	runErr := client.runSession(prompt)
	_ = in.Close()
	// Stop delivering events, but drain the pipes until the process exits.
	cancelRead()
	exitErr := execution.Stop(cmd, exited)
	code := cmd.ProcessState.ExitCode()
	return code, errors.Join(runErr, exitErr, stderrErr)
}

// Assistant messages persist only visible text, never model thinking or tool payloads.
func assistantText(data json.RawMessage) (string, error) {
	var event struct {
		Message struct {
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"message"`
	}
	if err := json.Unmarshal(data, &event); err != nil {
		return "", fmt.Errorf("Invalid DSH assistant message format: %w", err)
	}
	var parts []string
	for _, block := range event.Message.Content {
		if block.Type == "text" && block.Text != "" {
			parts = append(parts, block.Text)
		}
	}
	return strings.Join(parts, "\n"), nil
}

func eventText(data json.RawMessage) string {
	var value any
	if json.Unmarshal(data, &value) != nil {
		return string(data)
	}
	var parts []string
	var visit func(any)
	visit = func(v any) {
		switch x := v.(type) {
		case map[string]any:
			if text, ok := x["text"].(string); ok {
				parts = append(parts, text)
			}
			for _, key := range []string{"content", "message", "result", "output"} {
				if child, ok := x[key]; ok {
					visit(child)
				}
			}
		case []any:
			for _, child := range x {
				visit(child)
			}
		}
	}
	visit(value)
	if len(parts) == 0 {
		return string(data)
	}
	return strings.Join(parts, "\n")
}
