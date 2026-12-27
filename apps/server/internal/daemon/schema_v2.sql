-- The scheduler polls every 100 ms. Retain the original command receipts
-- for deduplication while keeping them out of the active queue.
CREATE INDEX active_journal_commands ON commands(created_at,id)
WHERE state<>'terminal';
PRAGMA user_version=2;
