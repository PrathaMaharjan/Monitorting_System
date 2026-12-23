import { db } from "@/lib/db";
import { nepalTimeZone } from "./nepal-time";
import type { ReportOptions } from "./report-options";

export type Metrics = {
  id: string; website: string; monitor: string | null; kind: string | null;
  checks: number; ok: number; failed: number; timed_out: number;
  responses: number; response_sum: number; low: number | null; high: number | null;
};
export type Trend = { bucket: Date; checks: number; ok: number; response: number | null };
export type IncidentRow = {
  website: string; monitor: string; title: string; status: string; severity: string;
  started_at: Date; resolved_at: Date | null; duration_seconds: number;
};

const scopedWebsites = `FROM websites w JOIN projects p ON p.id = w.project_id
  JOIN clients c ON c.id = p.client_id WHERE c.organization_id = $1
  AND ($2::uuid IS NULL OR w.id = $2)`;

export async function reportWebsites(organization: string) {
  return (await db.query<{ id: string; name: string; archived: boolean }>(
    `SELECT w.id, w.name, w.archived_at IS NOT NULL AS archived ${scopedWebsites} ORDER BY lower(w.name), w.id`,
    [organization, null],
  )).rows;
}

function measurementCte(group: ReportOptions["group"]) {
  return `WITH sites AS (SELECT w.id, w.name ${scopedWebsites}),
    scoped AS (
      SELECT m.id, m.name, m.type, sites.id AS website_id, sites.name AS website
      FROM sites JOIN monitors m ON m.website_id = sites.id
      ${group === "website" ? "WHERE m.is_website_uptime" : "WHERE m.type IN ('http', 'api')"}
    ), measured AS (
      SELECT r.id, r.monitor_id, r.status, r.response_time_ms, r.checked_at
      FROM check_results r JOIN scoped m ON m.id = r.monitor_id
      WHERE r.checked_at >= $3 AND r.checked_at < $4
        AND NOT EXISTS (SELECT 1 FROM maintenance_windows mw
          WHERE mw.website_id = m.website_id AND mw.starts_at <= r.checked_at AND mw.ends_at > r.checked_at)
    )`;
}

export async function reportMetrics(organization: string, options: ReportOptions) {
  const websiteGrouping = options.group === "website";
  const identity = websiteGrouping ? "SELECT s.id, s.name AS website, NULL::text AS monitor, NULL::text AS kind" :
    "SELECT s.id, s.website, s.name AS monitor, s.type AS kind";
  const relation = websiteGrouping
    ? "FROM sites s LEFT JOIN scoped m ON m.website_id = s.id LEFT JOIN measured r ON r.monitor_id = m.id"
    : "FROM scoped s LEFT JOIN measured r ON r.monitor_id = s.id";
  const grouping = websiteGrouping ? "s.id, s.name" : "s.id, s.website, s.name, s.type";
  return (await db.query<Metrics>(`${measurementCte(options.group)} ${identity},
    count(r.id)::int AS checks, count(*) FILTER (WHERE r.status = 'success')::int AS ok,
    count(*) FILTER (WHERE r.status = 'failure')::int AS failed, count(*) FILTER (WHERE r.status = 'timeout')::int AS timed_out,
    count(r.response_time_ms)::int AS responses, coalesce(sum(r.response_time_ms), 0)::float8 AS response_sum,
    min(r.response_time_ms) AS low, max(r.response_time_ms) AS high
    ${relation} GROUP BY ${grouping} ORDER BY lower(${websiteGrouping ? "s.name" : "s.website"}), s.id`,
    [organization, options.website, options.start, options.end])).rows;
}

export async function reportTrend(organization: string, options: ReportOptions) {
  const interval = Date.parse(options.end) - Date.parse(options.start) <= 86_400_000 ? "hour" : "day";
  return (await db.query<Trend>(`${measurementCte(options.group)}
    SELECT date_trunc('${interval}', checked_at, $5) AS bucket, count(*)::int AS checks,
      count(*) FILTER (WHERE status = 'success')::int AS ok, round(avg(response_time_ms))::int AS response
    FROM measured GROUP BY 1 ORDER BY 1`, [organization, options.website, options.start, options.end, nepalTimeZone])).rows;
}

export async function reportIncidents(organization: string, options: ReportOptions, preview = false) {
  return (await db.query<IncidentRow>(`WITH sites AS (SELECT w.id, w.name ${scopedWebsites})
    SELECT s.name AS website, m.name AS monitor, i.title, i.status, i.severity, i.started_at, i.resolved_at,
      greatest(0, floor(extract(epoch FROM (least(coalesce(i.resolved_at, now()), $4::timestamptz)
        - greatest(i.started_at, $3::timestamptz)))))::int AS duration_seconds
    FROM incidents i JOIN monitors m ON m.id = i.monitor_id JOIN sites s ON s.id = m.website_id
    WHERE i.started_at < $4 AND (i.resolved_at IS NULL OR i.resolved_at > $3)
    ORDER BY i.started_at DESC, i.id ${preview ? "LIMIT 101" : ""}`,
    [organization, options.website, options.start, options.end])).rows;
}

export const percentage = (value: number, total: number) => total ? value / total * 100 : null;
export const mean = (sum: number, count: number) => count ? Math.round(sum / count) : null;
