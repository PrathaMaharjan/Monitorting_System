import { type Job, type Queue } from "bullmq";
import type { Pool } from "pg";
import { checkDomain } from "./domain-check.js";
import { checkHttp } from "./http-check.js";
import { checkSsl } from "./ssl-check.js";

export const uptimeQueueName = "website-uptime";
const uptimeJobOptions = { attempts: 3, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 1000, removeOnFail: 500 } as const;

type UptimeJob = { monitorId: string; revision: string };
type Target = {
  target_url: string; timeout_ms: number; type: string;
  config: { expected: number[]; contentType?: string; requiredFields?: string[] };
};

const available = `m.is_enabled AND m.archived_at IS NULL AND w.is_active AND w.archived_at IS NULL
  AND (
    (m.is_website_uptime AND w.base_url = m.target_url
      AND w.http_interval_seconds = m.interval_seconds AND w.http_timeout_ms = m.timeout_ms
      AND to_jsonb(w.http_expected_status) = m.config->'expected')
    OR (m.type = 'api' AND m.config->>'kind' = 'http-endpoint' AND w.base_url = m.config->>'websiteUrl')
    OR (m.type = 'ssl' AND w.base_url LIKE 'https://%' AND m.target_url = w.base_url)
    OR (m.type = 'domain' AND m.target_url = w.base_url)
  )
  AND NOT EXISTS (SELECT 1 FROM maintenance_windows mw
    WHERE mw.website_id = w.id AND mw.starts_at <= now() AND mw.ends_at > now())`;

export async function registerUptime(queue: Queue) {
  await queue.upsertJobScheduler("dispatch-website-uptime", { every: 15_000 }, {
    name: "dispatch", data: {}, opts: uptimeJobOptions,
  });
}

async function dispatch(db: Pool, queue: Queue) {
  await db.query(`INSERT INTO monitors AS current_monitor (
    website_id, name, type, target_url, interval_seconds, timeout_ms, config, is_website_uptime
  )
  SELECT id, 'HTTP uptime', 'http', base_url, http_interval_seconds, http_timeout_ms,
    jsonb_build_object('expected', http_expected_status), true FROM websites WHERE is_active AND archived_at IS NULL
  ON CONFLICT (website_id) WHERE is_website_uptime DO UPDATE SET
    target_url = EXCLUDED.target_url, interval_seconds = EXCLUDED.interval_seconds,
    timeout_ms = EXCLUDED.timeout_ms, config = EXCLUDED.config, updated_at = now(),
    last_status = NULL, last_checked_at = NULL, next_check_at = NULL, consecutive_failures = 0
  WHERE (current_monitor.target_url, current_monitor.interval_seconds, current_monitor.timeout_ms, current_monitor.config)
    IS DISTINCT FROM (EXCLUDED.target_url, EXCLUDED.interval_seconds, EXCLUDED.timeout_ms, EXCLUDED.config)`);

  await db.query(`INSERT INTO monitors AS current_monitor (
    website_id, name, type, target_url, interval_seconds, timeout_ms
  )
  SELECT id, 'SSL certificate', 'ssl', base_url, 21600, 10000
  FROM websites WHERE is_active AND archived_at IS NULL AND base_url LIKE 'https://%'
  ON CONFLICT (website_id) WHERE type = 'ssl' DO UPDATE SET
    target_url = EXCLUDED.target_url, updated_at = now(), ssl_expires_at = NULL,
    last_status = NULL, last_checked_at = NULL, next_check_at = NULL, consecutive_failures = 0
  WHERE current_monitor.target_url IS DISTINCT FROM EXCLUDED.target_url`);

  await db.query(`INSERT INTO monitors AS current_monitor (
    website_id, name, type, target_url, interval_seconds, timeout_ms
  )
  SELECT id, 'Domain expiration', 'domain', base_url, 86400, 12000
  FROM websites WHERE is_active AND archived_at IS NULL
  ON CONFLICT (website_id) WHERE type = 'domain' DO UPDATE SET
    target_url = EXCLUDED.target_url, updated_at = now(), domain_expires_at = NULL, registered_domain = NULL,
    last_status = NULL, last_checked_at = NULL, next_check_at = NULL, consecutive_failures = 0
  WHERE current_monitor.target_url IS DISTINCT FROM EXCLUDED.target_url`);

  const { rows } = await db.query<{ id: string; revision: Date; slot: string }>(`SELECT m.id, m.updated_at AS revision,
      floor(extract(epoch FROM now()) / m.interval_seconds)::bigint AS slot
    FROM monitors m JOIN websites w ON w.id = m.website_id
    WHERE ${available} AND (m.next_check_at IS NULL OR m.next_check_at <= now())
    ORDER BY m.next_check_at NULLS FIRST, m.id LIMIT 200`);
  if (!rows.length) return;

  await queue.addBulk(rows.map(({ id, revision, slot }) => ({
    name: "check-http",
    data: { monitorId: id, revision: revision.toISOString() },
    opts: { ...uptimeJobOptions, jobId: `http-${id}-${revision.getTime()}-${slot}` },
  })));
}

async function check(db: Pool, jobId: string, { monitorId, revision }: UptimeJob) {
  // Verify that the scheduled configuration still matches the current website settings.
  const { rows: [target] } = await db.query<Target>(`SELECT m.target_url, m.timeout_ms, m.type, m.config
    FROM monitors m JOIN websites w ON w.id = m.website_id WHERE m.id = $1 AND ${available}
    AND date_trunc('milliseconds', m.updated_at) = $2::timestamptz
    AND (m.next_check_at IS NULL OR m.next_check_at <= now())
    AND NOT EXISTS (SELECT 1 FROM check_results WHERE monitor_id = m.id AND scheduled_job_id = $3)`, [monitorId, revision, jobId]);
  if (!target) return;

  const ssl = target.type === "ssl" ? await checkSsl(target.target_url, target.timeout_ms) : null;
  const domain = target.type === "domain" ? await checkDomain(target.target_url, target.timeout_ms) : null;
  const override = domain?.registration.domain ? (await db.query<{ expires_at: Date; registrar: string | null }>(`
    SELECT o.expires_at, o.registrar FROM monitors m
    JOIN websites w ON w.id = m.website_id JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
    JOIN domain_expiry_overrides o ON o.organization_id = c.organization_id AND o.domain_name = $2
    WHERE m.id = $1`, [monitorId, domain.registration.domain])).rows[0] : undefined;
  if (domain && override) {
    domain.status = "success";
    domain.error = null;
    domain.registration = { ...domain.registration, state: "registered", expiresAt: override.expires_at.toISOString(),
      expirySource: "Manual", registrar: override.registrar ?? domain.registration.registrar };
  }
  const result = ssl ?? domain ?? await checkHttp(target.target_url, target.timeout_ms, target.config.expected,
    target.type === "api" ? { contentType: target.config.contentType, requiredFields: target.config.requiredFields } : undefined);
  const certificate = ssl?.certificate;
  // Serialize writes for this monitor. An already recorded job cannot advance its counters a second time.
  await db.query(`WITH current_target AS (
      SELECT m.id FROM monitors m JOIN websites w ON w.id = m.website_id
      WHERE m.id = $1 AND ${available}
      AND date_trunc('milliseconds', m.updated_at) = $2::timestamptz
      AND (m.next_check_at IS NULL OR m.next_check_at <= now())
      FOR UPDATE OF m, w
    ), recorded AS (
      INSERT INTO check_results (monitor_id, scheduled_job_id, status, http_status, response_time_ms, error_message, response_metadata)
      SELECT id, $3, $4, $5, $6, $7, $8 FROM current_target
      ON CONFLICT (monitor_id, scheduled_job_id) WHERE scheduled_job_id IS NOT NULL DO NOTHING
      RETURNING monitor_id, checked_at, status
    )
    UPDATE monitors m SET last_checked_at = r.checked_at, last_status = r.status,
      next_check_at = r.checked_at + make_interval(secs => m.interval_seconds),
      ssl_expires_at = CASE WHEN m.type = 'ssl' THEN $9::timestamptz ELSE m.ssl_expires_at END,
      domain_expires_at = CASE WHEN m.type = 'domain' THEN $10::timestamptz ELSE m.domain_expires_at END,
      registered_domain = CASE WHEN m.type = 'domain' THEN $11::text ELSE m.registered_domain END,
      consecutive_failures = CASE WHEN r.status = 'success' THEN 0 ELSE m.consecutive_failures + 1 END
    FROM recorded r WHERE m.id = r.monitor_id`, [
    monitorId, revision, jobId, result.status, result.httpStatus, result.responseTimeMs, result.error,
    JSON.stringify(certificate ?? domain?.registration ?? {}), certificate?.expiresAt ?? null,
    domain?.registration.expiresAt ?? null, domain?.registration.domain ?? null,
  ]);
}

export async function runUptimeJob(db: Pool, queue: Queue, job: Job) {
  if (job.name === "dispatch") return dispatch(db, queue);
  if (job.name === "check-http" && job.id) return check(db, job.id, job.data as UptimeJob);
  throw new Error("Unknown uptime job");
}
