// Package rejection identifies expected command failures across domain and
// persistence boundaries. Infrastructure failures keep their original cause.
package rejection

type Error struct {
	Code, Message string
}

func (e *Error) Error() string { return e.Message }

func New(code, message string) *Error { return &Error{Code: code, Message: message} }
