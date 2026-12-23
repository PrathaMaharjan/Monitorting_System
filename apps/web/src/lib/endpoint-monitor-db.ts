import { db } from "@/lib/db";
import { validId } from "@/lib/catalog";
import type { EndpointConfig, EndpointMonitor } from "./endpoint-monitors";

const websiteScope = `FROM websites w JOIN projects p ON p.id = w.project_id
  JOIN clients c ON c.id = p.client_id WHERE c.organization_id = $1 AND w.archived_at IS NULL`;

export async function listEndpointWebsites(organization: string) {
  return (await db.query<{ id: string; name: string }>(
    `SELECT w.id, w.name ${websiteScope} ORDER BY lower(w.name), w.id`, [organization],
  )).rows;
}

export async function listEndpointMonitors(organization: string) {
  return (await db.query<EndpointMonitor>(`SELECT m.id, m.website_id, w.name AS website_name, w.is_active AS website_active,
    (w.base_url <> m.config->>'websiteUrl') AS needs_review,
    m.name, m.interval_seconds, m.timeout_ms, m.config, m.is_enabled, m.last_status, m.last_checked_at,
    (SELECT r.error_message FROM check_results r WHERE r.monitor_id = m.id AND r.checked_at = m.last_checked_at LIMIT 1) AS error_message
    FROM monitors m JOIN websites w ON w.id = m.website_id JOIN projects p ON p.id = w.project_id
    JOIN clients c ON c.id = p.client_id
    WHERE c.organization_id = $1 AND w.archived_at IS NULL AND m.archived_at IS NULL
    AND m.type = 'api' AND m.config->>'kind' = 'http-endpoint'
    ORDER BY lower(m.name), m.id`, [organization])).rows;
}

export function parseEndpoint(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const data = input as Record<string, unknown>;
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const path = typeof data.path === "string" ? data.path.trim() : "";
  const contentType = typeof data.contentType === "string" ? data.contentType.trim().toLowerCase() : "";
  const expected = data.expected ?? [];
  const fields = data.requiredFields ?? [];
  const interval = data.interval ?? 60;
  const timeout = data.timeout ?? 5000;
  const enabled = data.enabled ?? true;
  if (!name || name.length > 200 || !validId(data.websiteId) ||
      !path.startsWith("/") || path.startsWith("//") || path.length > 1024 || /[\\#\s\x00-\x1f\x7f]/.test(path) ||
      (contentType && (contentType.length > 100 || !/^[a-z0-9!#$&^_.+\-]+\/[a-z0-9!#$&^_.+\-]+$/.test(contentType))) ||
      !Array.isArray(expected) || expected.length > 20 ||
      !expected.every((code): code is number => typeof code === "number" && Number.isInteger(code) && code >= 100 && code <= 599) ||
      !Array.isArray(fields) || fields.length > 20 ||
      !fields.every((field): field is string => typeof field === "string" && field.length <= 100 && /^[\w-]+(?:\.[\w-]+)*$/.test(field)) ||
      typeof interval !== "number" || !Number.isInteger(interval) || interval < 30 || interval > 3600 ||
      typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < 1000 || timeout > 15000 ||
      typeof enabled !== "boolean") return null;
  return { name, websiteId: data.websiteId, path, contentType, expected: [...new Set(expected)],
    requiredFields: [...new Set(fields)], interval, timeout, enabled };
}

type Input = NonNullable<ReturnType<typeof parseEndpoint>>;

export async function saveEndpoint(organization: string, actor: string, input: Input, id?: string) {
  const { rows: [website] } = await db.query<{ base_url: string }>(
    `SELECT w.base_url ${websiteScope} AND w.id = $2`, [organization, input.websiteId],
  );
  if (!website) return { error: "Website not found.", status: 404 };
  const base = new URL(website.base_url);
  const target = new URL(input.path, base);
  if (!["http:", "https:"].includes(target.protocol) || target.origin !== base.origin || target.port || target.username || target.password) {
    return { error: "Choose a website on a standard HTTP or HTTPS port and enter a same-site path.", status: 400 };
  }
  const config: EndpointConfig = {
    kind: "http-endpoint", websiteUrl: website.base_url, path: input.path,
    expected: input.expected, contentType: input.contentType, requiredFields: input.requiredFields,
  };
  const params = [organization, input.websiteId, website.base_url, actor, input.name, target.href, input.interval,
    input.timeout, JSON.stringify(config), input.enabled, id ?? null];
  const change = id
    ? `UPDATE monitors AS m SET website_id = parent.id, name = $5, target_url = $6, interval_seconds = $7,
        timeout_ms = $8, config = $9, is_enabled = $10, updated_at = now(),
        last_status = NULL, last_checked_at = NULL, next_check_at = NULL, consecutive_failures = 0
      FROM parent WHERE m.id = $11 AND m.archived_at IS NULL AND m.type = 'api' AND m.config->>'kind' = 'http-endpoint'
      AND m.website_id IN (SELECT w.id ${websiteScope}) RETURNING m.id`
    : `INSERT INTO monitors (website_id, name, type, target_url, interval_seconds, timeout_ms, config, is_enabled)
      SELECT id, $5, 'api', $6, $7, $8, $9, $10 FROM parent RETURNING id`;
  const { rows: [saved] } = await db.query<{ id: string }>(`WITH parent AS (
      SELECT w.id ${websiteScope} AND w.id = $2 AND w.base_url = $3
    ), changed AS (${change}), audited AS (
      INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id)
      SELECT $1, $4, '${id ? "update" : "create"}', 'api_monitor', id FROM changed
    ) SELECT id FROM changed`, id ? params : params.slice(0, -1));
  return saved ? { id: saved.id } : { error: "Monitor or website not found. Reload the page and try again.", status: 404 };
}

export async function archiveEndpoint(organization: string, actor: string, id: string) {
  const { rowCount } = await db.query(`WITH archived AS (
      UPDATE monitors AS m SET archived_at = now(), is_enabled = false, next_check_at = NULL, updated_at = now()
      WHERE m.id = $2 AND m.type = 'api' AND m.config->>'kind' = 'http-endpoint' AND m.archived_at IS NULL
      AND m.website_id IN (SELECT w.id ${websiteScope}) RETURNING m.id
    ), closed AS (
      UPDATE incidents i SET status = 'resolved', resolved_at = now()
      FROM archived a WHERE i.monitor_id = a.id AND i.status IN ('open', 'acknowledged') RETURNING i.id
    ), events AS (
      INSERT INTO incident_events (incident_id, event_type, message)
      SELECT id, 'monitor_archived', 'Monitoring was stopped because the API monitor was archived.' FROM closed
    )
    INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id)
    SELECT $1, $3, 'archive', 'api_monitor', id FROM archived`, [organization, id, actor]);
  return Boolean(rowCount);
}
