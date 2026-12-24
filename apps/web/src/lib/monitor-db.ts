import { db } from "@/lib/db";

const monitorOrganizationScope = `FROM monitors m JOIN websites w ON w.id = m.website_id
  JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
  WHERE c.organization_id = $1`;

export const monitorScope = `${monitorOrganizationScope} AND w.archived_at IS NULL AND m.archived_at IS NULL
  AND (m.type <> 'ssl' OR w.base_url LIKE 'https://%')`;

export const monitorEnabled = `m.is_enabled AND w.is_active AND
  (m.type <> 'api' OR m.config->>'websiteUrl' = w.base_url)
  AND (m.type NOT IN ('ssl', 'domain') OR m.target_url = w.base_url)`;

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
  domain_state: string | null;
};

export async function listMonitors(organization: string, { limit, offset = 0, recent = false }: {
  limit: number; offset?: number; recent?: boolean;
}) {
  const order = recent ? "m.last_checked_at DESC NULLS LAST, m.name, m.id" : "lower(m.name), m.id";
  const { rows } = await db.query<MonitorRow>(`SELECT m.id, m.name, w.name AS website, m.type,
    m.interval_seconds, m.last_status, (${monitorEnabled}) IS TRUE AS is_enabled, m.last_checked_at,
    (SELECT r.http_status FROM check_results r WHERE r.monitor_id = m.id AND r.checked_at = m.last_checked_at LIMIT 1) AS http_status,
    (SELECT r.response_time_ms FROM check_results r WHERE r.monitor_id = m.id AND r.checked_at = m.last_checked_at LIMIT 1) AS response_time_ms,
    CASE WHEN m.type = 'domain' THEN (SELECT r.response_metadata->>'state' FROM check_results r
      WHERE r.monitor_id = m.id AND r.checked_at = m.last_checked_at ORDER BY r.id DESC LIMIT 1) END AS domain_state
    ${monitorScope} ORDER BY ${order} LIMIT $2 OFFSET $3`,
    [organization, limit, offset]);
  return rows;
}

type MonitorDetails = Pick<MonitorRow, "id" | "name" | "website" | "type" | "interval_seconds"> & { archived: boolean };
type CheckRow = {
  id: string;
  checked_at: Date;
  status: "success" | "failure" | "timeout";
  http_status: number | null;
  response_time_ms: number | null;
  error_message: string | null;
  expires_at: string | null;
  issuer: string | null;
  domain: string | null;
  registrar: string | null;
  domain_state: string | null;
};

export async function monitorHistory(organization: string, monitorId: string, before: string | null, limit: number) {
  const { rows: [monitor] } = await db.query<MonitorDetails>(`SELECT m.id, m.name, w.name AS website, m.type,
    m.interval_seconds, (m.archived_at IS NOT NULL OR w.archived_at IS NOT NULL) AS archived
    ${monitorOrganizationScope} AND m.id = $2`, [organization, monitorId]);
  if (!monitor) return null;

  const { rows: checks } = await db.query<CheckRow>(`WITH scoped AS (SELECT m.id ${monitorOrganizationScope} AND m.id = $2)
    SELECT r.id, r.checked_at, r.status, r.http_status, r.response_time_ms, r.error_message,
      r.response_metadata->>'expiresAt' AS expires_at, r.response_metadata->>'issuer' AS issuer,
      r.response_metadata->>'domain' AS domain, r.response_metadata->>'registrar' AS registrar,
      r.response_metadata->>'state' AS domain_state
    FROM scoped s JOIN check_results r ON r.monitor_id = s.id
    LEFT JOIN check_results cursor ON cursor.monitor_id = s.id AND cursor.id = $3
    WHERE cursor.id IS NULL OR (r.checked_at, r.id) < (cursor.checked_at, cursor.id)
    ORDER BY r.checked_at DESC, r.id DESC LIMIT $4`, [organization, monitorId, before, limit]);
  return { monitor, checks };
}
