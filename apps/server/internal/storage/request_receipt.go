package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

type receiptRow struct {
	RequestHash string
	Result      string
	Cancelled   bool
}

type receiptPolicy[T any] struct {
	invalidCode  string
	conflictMsg  string
	cancelledMsg string
	isCancelled  func(T) bool
}

func lookupRequestReceipt[T any](
	ctx context.Context,
	request string,
	input any,
	policy receiptPolicy[T],
	load func(context.Context, string) (receiptRow, error),
) (result T, found bool, hash string, err error) {
	if !validText(request, 128, false) {
		return result, false, "", problem(policy.invalidCode, "A stable request ID is required.")
	}
	raw, err := json.Marshal(input)
	if err != nil {
		return result, false, "", err
	}
	hash = remoteHash(raw)
	old, err := load(ctx, request)
	if errors.Is(err, sql.ErrNoRows) {
		return result, false, hash, nil
	}
	if err != nil {
		return result, false, hash, err
	}
	if old.Cancelled {
		return result, false, hash, problem("request_cancelled", policy.cancelledMsg)
	}
	if policy.isCancelled != nil {
		if err = json.Unmarshal([]byte(old.Result), &result); err != nil {
			return result, false, hash, err
		}
		if policy.isCancelled(result) {
			return result, false, hash, problem("request_cancelled", policy.cancelledMsg)
		}
		if old.RequestHash != hash {
			var zero T
			return zero, false, hash, problem("request_conflict", policy.conflictMsg)
		}
		return result, true, hash, nil
	}
	if old.RequestHash != hash {
		return result, false, hash, problem("request_conflict", policy.conflictMsg)
	}
	err = json.Unmarshal([]byte(old.Result), &result)
	return result, err == nil, hash, err
}

func saveRequestReceipt[T any](
	ctx context.Context,
	request, hash string,
	result T,
	save func(ctx context.Context, request, hash, encoded string) error,
) error {
	raw, err := json.Marshal(result)
	if err != nil {
		return err
	}
	return save(ctx, request, hash, string(raw))
}
