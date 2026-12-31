-- Standalone "Under the Tree" gift showcases (e.g. for an iPad under the
-- Christmas tree, outside of Secret Santa draws). Links use capability tokens
-- stored only as SHA-256 hashes.
CREATE TABLE IF NOT EXISTS gift_trees (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT,
  view_token_hash TEXT NOT NULL,
  edit_token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_trees_view_token ON gift_trees(view_token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_trees_edit_token ON gift_trees(edit_token_hash);

CREATE TABLE IF NOT EXISTS tree_gifts (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES gift_trees(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  recipient_name TEXT NOT NULL,
  sender_name TEXT,
  title TEXT,
  message TEXT NOT NULL,
  gift_code TEXT,
  gift_url TEXT,
  wrap_style TEXT NOT NULL DEFAULT 'crimson',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  opened_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tree_gifts_tree ON tree_gifts(tree_id, position);
