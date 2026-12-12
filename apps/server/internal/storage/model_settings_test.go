package storage

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestModelSettingsCancellationAtAdmissionAndSettlement(t *testing.T) {
	s := testStore(t)
	admin, _ := teamUsers(t, s)
	// Hold the only connection so the first save must wait for admission.
	conn, err := s.db.Conn(admin)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	ctx, cancel := context.WithCancel(admin)
	defer cancel()
	done := make(chan error, 1)
	waitCount := s.db.Stats().WaitCount
	go func() {
		done <- s.SaveModelSettings(ctx, func() (string, error) {
			return "", errors.New("unexpected private save")
		})
	}()
	deadline := time.Now().Add(time.Second * 5)
	for s.db.Stats().WaitCount == waitCount {
		if time.Now().After(deadline) {
			t.Fatal("save did not enter admission")
		}
		time.Sleep(time.Millisecond)
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("cancelled admission waited for the writer")
	}
	if err := conn.Close(); err != nil {
		t.Fatal(err)
	}
	ctx, disconnect := context.WithCancel(admin)
	defer disconnect()
	if err := s.SaveModelSettings(ctx, func() (string, error) {
		disconnect()
		return "fixture-revision", nil
	}); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM management_events WHERE object_id = 'fixture-revision' AND action = 'model.updated'").Scan(&count); err != nil || count != 1 {
		t.Fatalf("admitted save audit count: %d, %v", count, err)
	}
}
