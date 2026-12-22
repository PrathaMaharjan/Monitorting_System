CREATE INDEX incidents_monitor_resolution_idx ON incidents (monitor_id, resolved_at DESC) WHERE resolved_at IS NOT NULL;

CREATE FUNCTION record_monitor_incident() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  failure_start timestamptz;
BEGIN
  IF NEW.last_checked_at IS NULL OR NEW.last_checked_at IS NOT DISTINCT FROM OLD.last_checked_at THEN
    RETURN NEW;
  END IF;

  IF NEW.last_status = 'success' THEN
    WITH closed AS (
      UPDATE incidents SET status = 'resolved', resolved_at = NEW.last_checked_at
      WHERE monitor_id = NEW.id AND status IN ('open', 'acknowledged')
      RETURNING id
    )
    INSERT INTO incident_events (incident_id, event_type, message)
    SELECT id, 'recovered', 'A scheduled check confirmed recovery.' FROM closed;
  ELSIF NEW.last_status IN ('failure', 'timeout') AND NEW.consecutive_failures >= 3 THEN
    SELECT min(checked_at) INTO failure_start FROM (
      SELECT checked_at FROM check_results WHERE monitor_id = NEW.id
      ORDER BY checked_at DESC, id DESC LIMIT 3
    ) AS recent;

    WITH opened AS (
      INSERT INTO incidents (monitor_id, severity, status, title, started_at)
      SELECT NEW.id, CASE WHEN NEW.type = 'http' THEN 'critical' ELSE 'warning' END,
        'open', NEW.name || ' is failing', COALESCE(failure_start, NEW.last_checked_at)
      WHERE NOT EXISTS (
        SELECT 1 FROM incidents WHERE monitor_id = NEW.id AND resolved_at >= failure_start
      )
      ON CONFLICT (monitor_id) WHERE status IN ('open', 'acknowledged') DO NOTHING
      RETURNING id
    )
    INSERT INTO incident_events (incident_id, event_type, message)
    SELECT id, 'opened', 'Three consecutive checks failed.' FROM opened;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER monitor_check_incident
AFTER UPDATE OF last_checked_at ON monitors
FOR EACH ROW EXECUTE FUNCTION record_monitor_incident();
