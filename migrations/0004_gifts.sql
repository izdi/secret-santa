-- Digital / revealed gifts sent from a Secret Santa to their giftee.
-- One gift per (group_id, santa_id, giftee_id) pair. Only SHA-256 hashes of
-- gift link tokens are stored (token_hash for the initial link, email_token_hash
-- for any freshly emailed link so previous links keep working).
CREATE TABLE IF NOT EXISTS gifts (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  santa_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  giftee_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  email_token_hash TEXT,
  title TEXT,
  message TEXT NOT NULL,
  gift_url TEXT,
  wrap_style TEXT NOT NULL DEFAULT 'crimson',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  emailed_at TEXT,
  opened_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gifts_pair ON gifts(group_id, santa_id, giftee_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gifts_token ON gifts(token_hash);
CREATE INDEX IF NOT EXISTS idx_gifts_email_token ON gifts(email_token_hash);
CREATE INDEX IF NOT EXISTS idx_gifts_group ON gifts(group_id);
