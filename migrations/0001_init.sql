-- Secret Santa schema
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  budget TEXT,
  exchange_date TEXT,
  description TEXT,
  admin_token_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  drawn_at TEXT
);

CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  wishlist TEXT,
  token_hash TEXT NOT NULL,
  giftee_id TEXT REFERENCES participants(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_participants_group ON participants(group_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_token ON participants(token_hash);

CREATE TABLE IF NOT EXISTS exclusions (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  a_id TEXT NOT NULL,
  b_id TEXT NOT NULL,
  PRIMARY KEY (group_id, a_id, b_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  santa_id TEXT NOT NULL,
  giftee_id TEXT NOT NULL,
  from_role TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(group_id, santa_id, giftee_id);
