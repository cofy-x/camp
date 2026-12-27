-- +goose Up
-- A Server crash can bypass normal proxy cleanup. Reconcile only the live
-- proxy flag. Keep every terminal receipt, interruption reason and charge.
UPDATE run_attempts SET model_in_flight=0 WHERE status='finished' AND model_in_flight=1;
