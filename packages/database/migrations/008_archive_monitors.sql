ALTER TABLE monitors
  ADD COLUMN archived_at timestamptz,
  ADD CONSTRAINT archived_monitor_is_disabled CHECK (archived_at IS NULL OR NOT is_enabled);
