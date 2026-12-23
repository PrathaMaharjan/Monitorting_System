import { db } from "@/lib/db";

export const monitorScope = `FROM monitors m JOIN websites w ON w.id = m.website_id
  JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
  WHERE c.organization_id = $1 AND w.archived_at IS NULL AND m.archived_at IS NULL`;

export const monitorEnabled = `m.is_enabled AND w.is_active AND
  (m.type <> 'api' OR m.config->>'websiteUrl' = w.base_url)`;

export type MonitorRow = {
  id: string;
  name: string;
  website: string;
  type: string;
  interval_seconds: number;
  last_status: string | null;
  is_enabled: boolean;
  last_checked_at: Date | null;
  http_status: number | null;
  response_time_ms: number | null;
};

export async function listMonitors(organization: string, { limit, offset = 0, recent = false }: {
  limit: number; offset?: number; recent?: boolean;
}) {
  const order = recent ? "m.last_checked_at DESC NULLS LAST, m.name, m.id" : "lower(m.name), m.id";
  const { rows } = await db.query<MonitorRow>(`SELECT m.id, m.name, w.name AS website, m.type,
    m.interval_seconds, m.last_status, (${monitorEnabled}) IS TRUE AS is_enabled, m.last_checked_at,
    (SELECT r.http_status FROM check_results r WHERE r.monitor_id = m.id AND r.checked_at = m.last_checked_at LIMIT 1) AS http_status,
    (SELECT r.response_time_ms FROM check_results r WHERE r.monitor_id = m.id AND r.checked_at = m.last_checked_at LIMIT 1) AS response_time_ms
    ${monitorScope} ORDER BY ${order} LIMIT $2 OFFSET $3`,
    [organization, limit, offset]);
  return rows;
}
