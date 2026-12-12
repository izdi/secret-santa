-- Normalized name key (NFKC + JS lower-case + collapsed whitespace, computed by
-- the Worker) with a UNIQUE index, so two concurrent joins with the same name
-- cannot both succeed and case-folding is not limited to ASCII.
ALTER TABLE participants ADD COLUMN name_key TEXT;
UPDATE participants SET name_key = lower(name) WHERE name_key IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_group_name ON participants(group_id, name_key);
