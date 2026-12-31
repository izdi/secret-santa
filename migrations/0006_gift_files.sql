-- Optional PDF / image file attachments stored in Cloudflare R2 (env.FILES).
ALTER TABLE gifts ADD COLUMN file_key TEXT;
ALTER TABLE gifts ADD COLUMN file_name TEXT;
ALTER TABLE gifts ADD COLUMN file_type TEXT;
ALTER TABLE gifts ADD COLUMN file_size INTEGER;

ALTER TABLE tree_gifts ADD COLUMN file_key TEXT;
ALTER TABLE tree_gifts ADD COLUMN file_name TEXT;
ALTER TABLE tree_gifts ADD COLUMN file_type TEXT;
ALTER TABLE tree_gifts ADD COLUMN file_size INTEGER;
