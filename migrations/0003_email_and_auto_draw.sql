-- Optional email notifications and the scheduled (automatic) draw.
-- Emails are optional; token hashes only (the emailed draw link gets its own
-- fresh token so the join-time token never has to be stored in plaintext).
ALTER TABLE participants ADD COLUMN email TEXT;
ALTER TABLE participants ADD COLUMN email_token_hash TEXT;
ALTER TABLE participants ADD COLUMN notified_at TEXT;
CREATE INDEX IF NOT EXISTS idx_participants_email_token ON participants(email_token_hash);
ALTER TABLE groups ADD COLUMN organizer_email TEXT;
ALTER TABLE groups ADD COLUMN draw_at TEXT;
