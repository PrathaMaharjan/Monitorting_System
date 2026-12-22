CREATE UNIQUE INDEX notification_channels_unique_email_idx
  ON notification_channels (organization_id, lower(configuration->>'recipient'))
  WHERE channel_type = 'email' AND configuration ? 'recipient';

ALTER TABLE notification_deliveries
  ADD COLUMN incident_event_id uuid REFERENCES incident_events(id),
  ADD COLUMN recipient text,
  ADD COLUMN subject text,
  ADD COLUMN body text,
  ADD COLUMN sender text,
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN lease_token uuid,
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN provider_id text,
  DROP CONSTRAINT notification_deliveries_status_check;

ALTER TABLE notification_deliveries ADD CONSTRAINT notification_deliveries_status_check
  CHECK (status IN ('pending', 'sent', 'failed', 'cancelled'));

CREATE UNIQUE INDEX notification_deliveries_event_channel_idx
  ON notification_deliveries (incident_event_id, channel_id);

CREATE INDEX notification_deliveries_due_idx
  ON notification_deliveries (next_attempt_at, created_at) WHERE status = 'pending' AND incident_event_id IS NOT NULL;

CREATE FUNCTION queue_incident_email() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  event_label text;
BEGIN
  IF NEW.event_type NOT IN ('opened', 'recovered') THEN
    RETURN NEW;
  END IF;
  event_label := CASE WHEN NEW.event_type = 'opened' THEN 'Downtime' ELSE 'Recovery' END;

  INSERT INTO notification_deliveries (incident_id, incident_event_id, channel_id, status, recipient, subject, body)
  SELECT i.id, NEW.id, n.id, 'pending', n.configuration->>'recipient',
    left('Sitewatch ' || event_label || ': ' || regexp_replace(w.name, '[[:cntrl:]]', ' ', 'g'), 200),
    concat_ws(E'\n', 'Sitewatch ' || event_label || ' alert', '',
      'Website: ' || w.name, 'Monitor: ' || m.name, 'Incident: ' || i.title,
      'Severity: ' || i.severity, 'Event (UTC): ' || to_char(NEW.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
      '', NEW.message, 'Review the incident in Sitewatch.')
  FROM incidents i JOIN monitors m ON m.id = i.monitor_id
    JOIN websites w ON w.id = m.website_id JOIN projects p ON p.id = w.project_id
    JOIN clients c ON c.id = p.client_id
    JOIN notification_channels n ON n.organization_id = c.organization_id
  WHERE i.id = NEW.incident_id AND n.channel_type = 'email' AND n.is_enabled
    AND n.configuration->>'recipient' IS NOT NULL
    AND n.configuration->(CASE WHEN NEW.event_type = 'opened' THEN 'downtime' ELSE 'recovery' END) = 'true'::jsonb
    AND CASE n.configuration->>'minimumSeverity'
      WHEN 'critical' THEN i.severity = 'critical'
      WHEN 'warning' THEN i.severity IN ('warning', 'critical')
      ELSE true END
  ON CONFLICT (incident_event_id, channel_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER incident_event_email
AFTER INSERT ON incident_events
FOR EACH ROW EXECUTE FUNCTION queue_incident_email();
