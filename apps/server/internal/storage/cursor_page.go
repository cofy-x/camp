package storage

import "encoding/json"

// cursorPageRows measures a page whose envelope is fixed while records are
// appended. Callers reserve space for their own continuation and choose its
// position when the next whole record will not fit.
type cursorPageRows[T any] struct {
	items     *[]T
	remaining int
	oversized string
}

func newCursorPageRows[T any](emptyPage any, items *[]T, maxBytes, reserve int, oversized string) (cursorPageRows[T], error) {
	header, err := json.Marshal(emptyPage)
	return cursorPageRows[T]{
		items: items, remaining: maxBytes - reserve - len(header) - 1, // HTTP newline
		oversized: oversized,
	}, err
}

func (p *cursorPageRows[T]) append(item T) (bool, error) {
	encoded, err := json.Marshal(item)
	if err != nil {
		return false, err
	}
	size := len(encoded)
	if len(*p.items) > 0 {
		size++ // array comma
	}
	if size > p.remaining {
		if len(*p.items) == 0 {
			return false, problem("invalid_page", p.oversized)
		}
		return false, nil
	}
	*p.items = append(*p.items, item)
	p.remaining -= size
	return true, nil
}
