ALTER TABLE monitors ADD COLUMN ssl_expires_at timestamptz;
CREATE UNIQUE INDEX monitors_one_ssl_per_website_idx ON monitors (website_id) WHERE type = 'ssl';

ALTER TABLE notification_deliveries
  ALTER COLUMN incident_id DROP NOT NULL,
  ADD COLUMN ssl_monitor_id uuid REFERENCES monitors(id),
  ADD COLUMN ssl_expires_at timestamptz,
  ADD COLUMN ssl_threshold smallint,
  ADD CONSTRAINT notification_deliveries_source_check CHECK (
    (incident_id IS NOT NULL AND ssl_monitor_id IS NULL AND ssl_expires_at IS NULL AND ssl_threshold IS NULL)
    OR (incident_id IS NULL AND incident_event_id IS NULL AND ssl_monitor_id IS NOT NULL
      AND ssl_expires_at IS NOT NULL AND ssl_threshold IS NOT NULL AND ssl_threshold IN (30, 14, 7, 1))
  );

CREATE UNIQUE INDEX notification_deliveries_ssl_reminder_idx
  ON notification_deliveries (ssl_monitor_id, ssl_expires_at, ssl_threshold, channel_id, recipient)
  WHERE ssl_monitor_id IS NOT NULL;

CREATE INDEX notification_deliveries_ssl_due_idx
  ON notification_deliveries (next_attempt_at, created_at)
  WHERE status = 'pending' AND ssl_monitor_id IS NOT NULL;

CREATE FUNCTION queue_ssl_reminders() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  days_left integer;
  reminder_threshold integer;
BEGIN
  IF NEW.type <> 'ssl' OR NEW.last_status IS DISTINCT FROM 'success' OR NEW.ssl_expires_at IS NULL
    OR NEW.last_checked_at IS NULL OR NEW.last_checked_at IS NOT DISTINCT FROM OLD.last_checked_at THEN
    RETURN NEW;
  END IF;

  days_left := ceil(extract(epoch FROM (NEW.ssl_expires_at - NEW.last_checked_at)) / 86400);
  IF days_left < 1 OR days_left > 30 THEN
    RETURN NEW;
  END IF;
  SELECT min(days) INTO reminder_threshold FROM (VALUES (1), (7), (14), (30)) AS thresholds(days)
    WHERE days >= days_left;

  INSERT INTO notification_deliveries
    (ssl_monitor_id, ssl_expires_at, ssl_threshold, channel_id, status, recipient, subject, body)
  SELECT NEW.id, NEW.ssl_expires_at, reminder_threshold, n.id, 'pending', n.configuration->>'recipient',
    left('Sitewatch SSL expiry: ' || regexp_replace(w.name, '[[:cntrl:]]', ' ', 'g'), 200),
    concat_ws(E'\n', 'Sitewatch SSL expiry reminder', '', 'Website: ' || w.name,
      'Certificate expiry (Nepal time): ' || to_char(NEW.ssl_expires_at AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD HH24:MI'),
      'Days remaining: ' || days_left, '', 'Review SSL certificates in Sitewatch.')
  FROM websites w JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
  JOIN notification_channels n ON n.organization_id = c.organization_id
  WHERE w.id = NEW.website_id AND n.channel_type = 'email' AND n.is_enabled
    AND n.configuration->>'recipient' IS NOT NULL AND n.configuration->'sslExpiry' = 'true'::jsonb
  ON CONFLICT (ssl_monitor_id, ssl_expires_at, ssl_threshold, channel_id, recipient)
    WHERE ssl_monitor_id IS NOT NULL DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER monitor_ssl_expiry_notification
AFTER UPDATE OF last_checked_at ON monitors
FOR EACH ROW EXECUTE FUNCTION queue_ssl_reminders();
