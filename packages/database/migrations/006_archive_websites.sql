ALTER TABLE websites
  ADD COLUMN archived_at timestamptz,
  ADD CONSTRAINT archived_website_is_inactive CHECK (archived_at IS NULL OR NOT is_active);
