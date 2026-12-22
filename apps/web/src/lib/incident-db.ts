import { db } from "@/lib/db";
import type { Incident, IncidentFilters, MaintenanceWindow } from "./incidents";

const websiteScope = `FROM websites w JOIN projects p ON p.id = w.project_id
  JOIN clients c ON c.id = p.client_id WHERE c.organization_id = $1`;

export async function listIncidents(organization: string, filters: IncidentFilters, page: number) {
  return (await db.query<Incident>(`WITH selected AS (
      SELECT i.*
      FROM incidents i JOIN monitors m ON m.id = i.monitor_id
      WHERE m.website_id IN (SELECT w.id ${websiteScope}
        AND ($4::uuid IS NULL OR w.id = $4) AND ($5::uuid IS NULL OR c.id = $5))
        AND ($2 = 'all' OR i.status = $2 OR ($2 = 'active' AND i.status IN ('open', 'acknowledged')))
        AND ($6::text IS NULL OR i.severity = $6)
      ORDER BY i.started_at DESC, i.id LIMIT 21 OFFSET $3
    )
    SELECT i.id, i.title, i.status, i.severity, i.started_at::text, i.acknowledged_at::text, i.resolved_at::text,
      w.name AS website, p.name AS project, c.name AS client, m.name AS monitor,
      (SELECT r.error_message FROM check_results r WHERE r.monitor_id = m.id
        AND r.checked_at >= i.started_at AND (i.resolved_at IS NULL OR r.checked_at <= i.resolved_at)
        AND r.status <> 'success' ORDER BY r.checked_at DESC, r.id DESC LIMIT 1) AS latest_error,
      COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at, e.id)
        FROM incident_events e WHERE e.incident_id = i.id), '[]') AS events,
      COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.checked_at DESC, r.id)
        FROM (SELECT id, status, http_status, error_message, checked_at FROM check_results r
          WHERE r.monitor_id = m.id AND r.checked_at >= i.started_at AND (i.resolved_at IS NULL OR r.checked_at <= i.resolved_at)
          ORDER BY checked_at DESC, id LIMIT 10) r), '[]') AS checks
    FROM selected i JOIN monitors m ON m.id = i.monitor_id JOIN websites w ON w.id = m.website_id
    JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
    ORDER BY i.started_at DESC, i.id`, [organization, filters.status, (page - 1) * 20,
    filters.website || null, filters.client || null, filters.severity || null])).rows;
}

export async function incidentFilterOptions(organization: string) {
  const [websites, clients] = await Promise.all([
    db.query<{ id: string; name: string }>(`SELECT w.id, w.name ${websiteScope} ORDER BY lower(w.name), w.id`, [organization]),
    db.query<{ id: string; name: string }>("SELECT id, name FROM clients WHERE organization_id = $1 ORDER BY lower(name), id", [organization]),
  ]);
  return { websites: websites.rows, clients: clients.rows };
}

type IncidentAction = "acknowledge" | "resolve" | "note";

export async function changeIncident(organization: string, id: string, action: IncidentAction, message: string) {
  const scope = `WHERE i.id = $2 AND i.monitor_id IN
    (SELECT m.id FROM monitors m WHERE m.website_id IN (SELECT w.id ${websiteScope}))`;
  const updates = {
    acknowledge: "SET status = 'acknowledged', acknowledged_at = now()",
    resolve: "SET status = 'resolved', resolved_at = now()",
  };
  const target = action === "note" ? `SELECT i.id FROM incidents i ${scope}` :
    `UPDATE incidents i ${updates[action]} ${scope}
      AND ${action === "acknowledge" ? "i.status = 'open'" : "i.status IN ('open', 'acknowledged')"} RETURNING i.id`;
  const result = await db.query(`WITH target AS (${target})
    INSERT INTO incident_events (incident_id, event_type, message)
    SELECT id, $3, $4 FROM target RETURNING incident_id`, [organization, id, action, message]);
  return Boolean(result.rowCount);
}

export async function maintenanceData(organization: string) {
  const [websites, windows] = await Promise.all([
    db.query<{ id: string; name: string }>(`SELECT w.id, w.name ${websiteScope} AND w.archived_at IS NULL
      ORDER BY lower(w.name), w.id`, [organization]),
    db.query<MaintenanceWindow>(`SELECT mw.id, w.name AS website, mw.description, mw.starts_at::text, mw.ends_at::text,
      CASE WHEN mw.starts_at > now() THEN 'Scheduled' WHEN mw.ends_at > now() THEN 'In progress' ELSE 'Ended' END AS state
      FROM maintenance_windows mw JOIN websites w ON w.id = mw.website_id
      JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
      WHERE c.organization_id = $1 AND w.archived_at IS NULL
      ORDER BY (mw.ends_at <= now()), mw.starts_at DESC LIMIT 100`, [organization]),
  ]);
  return { websites: websites.rows, windows: windows.rows };
}

export async function scheduleMaintenance(organization: string, actor: string, website: string, description: string, starts: string, ends: string) {
  const { rowCount } = await db.query(`WITH added AS (
      INSERT INTO maintenance_windows (website_id, description, starts_at, ends_at)
      SELECT w.id, $3, $4, $5 ${websiteScope} AND w.id = $2 AND w.archived_at IS NULL
      RETURNING id
    ) INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id)
      SELECT $1, $6, 'create', 'maintenance_window', id FROM added`,
    [organization, website, description || null, starts, ends, actor]);
  return Boolean(rowCount);
}

export async function endMaintenance(organization: string, actor: string, id: string) {
  const scope = `WHERE mw.id = $2 AND mw.website_id IN (SELECT w.id ${websiteScope} AND w.archived_at IS NULL)`;
  const { rowCount } = await db.query(`WITH cancelled AS (
      DELETE FROM maintenance_windows mw ${scope} AND mw.starts_at >= statement_timestamp() RETURNING mw.id
    ), ended AS (
      UPDATE maintenance_windows mw SET ends_at = statement_timestamp() ${scope}
        AND mw.starts_at < statement_timestamp() AND mw.ends_at > statement_timestamp() RETURNING mw.id
    )
    INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id)
    SELECT $1::uuid, $3::uuid, 'cancel', 'maintenance_window', id FROM cancelled
    UNION ALL SELECT $1::uuid, $3::uuid, 'end', 'maintenance_window', id FROM ended`, [organization, id, actor]);
  return Boolean(rowCount);
}
