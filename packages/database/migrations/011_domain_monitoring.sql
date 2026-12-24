ALTER TABLE monitors
  ADD COLUMN registered_domain text,
  ADD COLUMN domain_expires_at timestamptz;

CREATE UNIQUE INDEX monitors_one_domain_per_website_idx
  ON monitors (website_id) WHERE type = 'domain';

DROP TRIGGER monitor_check_incident ON monitors;
CREATE TRIGGER monitor_check_incident
AFTER UPDATE OF last_checked_at ON monitors
FOR EACH ROW WHEN (NEW.type <> 'domain')
EXECUTE FUNCTION record_monitor_incident();

ALTER TABLE notification_deliveries
  ADD COLUMN domain_monitor_id uuid REFERENCES monitors(id),
  ADD COLUMN domain_name text,
  ADD COLUMN domain_expires_at timestamptz,
  ADD COLUMN domain_threshold smallint,
  DROP CONSTRAINT notification_deliveries_source_check,
  ADD CONSTRAINT notification_deliveries_source_check CHECK (
    (domain_monitor_id IS NULL AND domain_name IS NULL AND domain_expires_at IS NULL AND domain_threshold IS NULL
      AND ((incident_id IS NOT NULL AND ssl_monitor_id IS NULL AND ssl_expires_at IS NULL AND ssl_threshold IS NULL)
        OR (incident_id IS NULL AND incident_event_id IS NULL AND ssl_monitor_id IS NOT NULL
          AND ssl_expires_at IS NOT NULL AND ssl_threshold IS NOT NULL AND ssl_threshold IN (30, 14, 7, 1))))
    OR (domain_monitor_id IS NOT NULL AND domain_name IS NOT NULL AND domain_expires_at IS NOT NULL
      AND domain_threshold IS NOT NULL AND domain_threshold IN (30, 14, 7, 1)
      AND incident_id IS NULL AND incident_event_id IS NULL
      AND ssl_monitor_id IS NULL AND ssl_expires_at IS NULL AND ssl_threshold IS NULL)
  );

CREATE UNIQUE INDEX notification_deliveries_domain_reminder_idx
  ON notification_deliveries (domain_name, domain_expires_at, domain_threshold, channel_id, recipient)
  WHERE domain_monitor_id IS NOT NULL;

CREATE INDEX notification_deliveries_domain_due_idx
  ON notification_deliveries (next_attempt_at, created_at)
  WHERE status = 'pending' AND domain_monitor_id IS NOT NULL;

CREATE INDEX monitors_registered_domain_idx
  ON monitors (registered_domain, domain_expires_at)
  WHERE type = 'domain' AND archived_at IS NULL;

CREATE FUNCTION queue_domain_reminders() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  days_left integer;
  reminder_threshold integer;
BEGIN
  IF NEW.last_status IS DISTINCT FROM 'success' OR NEW.registered_domain IS NULL OR NEW.domain_expires_at IS NULL
    OR NEW.last_checked_at IS NULL OR NEW.last_checked_at IS NOT DISTINCT FROM OLD.last_checked_at THEN
    RETURN NEW;
  END IF;

  days_left := ceil(extract(epoch FROM (NEW.domain_expires_at - NEW.last_checked_at)) / 86400);
  IF days_left < 1 OR days_left > 30 THEN
    RETURN NEW;
  END IF;
  SELECT min(days) INTO reminder_threshold FROM (VALUES (1), (7), (14), (30)) AS thresholds(days)
    WHERE days >= days_left;

  INSERT INTO notification_deliveries
    (domain_monitor_id, domain_name, domain_expires_at, domain_threshold, channel_id, status, recipient, subject, body)
  SELECT NEW.id, NEW.registered_domain, NEW.domain_expires_at, reminder_threshold, n.id, 'pending', n.configuration->>'recipient',
    'Sitewatch domain expiry: ' || NEW.registered_domain,
    concat_ws(E'\n', 'Sitewatch domain expiry reminder', '', 'Registered domain: ' || NEW.registered_domain,
      'Reported expiry (Nepal time): ' || to_char(NEW.domain_expires_at AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD HH24:MI'),
      'Days remaining: ' || days_left, '', 'Confirm the renewal date with your registrar.')
  FROM websites w JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
  JOIN notification_channels n ON n.organization_id = c.organization_id
  WHERE w.id = NEW.website_id AND n.channel_type = 'email' AND n.is_enabled
    AND n.configuration->>'recipient' IS NOT NULL AND n.configuration->'domainExpiry' = 'true'::jsonb
  ON CONFLICT (domain_name, domain_expires_at, domain_threshold, channel_id, recipient)
    WHERE domain_monitor_id IS NOT NULL DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER monitor_domain_expiry_notification
AFTER UPDATE OF last_checked_at ON monitors
FOR EACH ROW WHEN (NEW.type = 'domain')
EXECUTE FUNCTION queue_domain_reminders();
