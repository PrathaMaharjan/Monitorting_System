import { validId } from "@/lib/catalog";
import { db } from "@/lib/db";

type SampleInput = {
  cpuPercent: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  diskUsedBytes: number;
  diskTotalBytes: number;
  uptimeSeconds: number;
};

type SampleRow = {
  received_at: Date;
  cpu_percent: number;
  memory_used_bytes: number;
  memory_total_bytes: number;
  disk_used_bytes: number;
  disk_total_bytes: number;
  uptime_seconds: number;
};
type Server = {
  website_id: string;
  website: string;
  is_active: boolean;
  late: boolean;
  last_received_at: Date | null;
};

const websiteSource = `FROM websites w JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id`;

export function infrastructureWebsiteId() {
  const id = process.env.INFRA_WEBSITE_ID?.trim();
  return validId(id) ? id : null;
}

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function parseInfrastructureSample(input: unknown): SampleInput | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { cpuPercent, memoryUsedBytes, memoryTotalBytes, diskUsedBytes, diskTotalBytes, uptimeSeconds } = input as Record<string, unknown>;
  if (typeof cpuPercent !== "number" || !Number.isFinite(cpuPercent) || cpuPercent < 0 || cpuPercent > 100 ||
    !nonnegativeInteger(memoryUsedBytes) || !nonnegativeInteger(memoryTotalBytes) || !memoryTotalBytes || memoryUsedBytes > memoryTotalBytes ||
    !nonnegativeInteger(diskUsedBytes) || !nonnegativeInteger(diskTotalBytes) || !diskTotalBytes || diskUsedBytes > diskTotalBytes ||
    !nonnegativeInteger(uptimeSeconds)) return null;
  return { cpuPercent, memoryUsedBytes, memoryTotalBytes, diskUsedBytes, diskTotalBytes, uptimeSeconds };
}

export async function recordInfrastructureSample(websiteId: string, sample: SampleInput) {
  const { rows: [result] } = await db.query<{ configured: boolean; accepted: boolean }>(`WITH site AS (
      SELECT w.id, c.organization_id ${websiteSource} WHERE w.id = $1 AND w.is_active AND w.archived_at IS NULL
    ), accepted AS (
      INSERT INTO infrastructure_sources AS source (website_id, organization_id, last_received_at)
      SELECT id, organization_id, now() FROM site
      ON CONFLICT (website_id) DO UPDATE SET last_received_at = EXCLUDED.last_received_at
      WHERE source.organization_id = EXCLUDED.organization_id
        AND source.last_received_at <= EXCLUDED.last_received_at - interval '30 seconds'
      RETURNING website_id, last_received_at
    ), saved AS (
      INSERT INTO infrastructure_samples (
        website_id, received_at, cpu_percent, memory_used_bytes, memory_total_bytes,
        disk_used_bytes, disk_total_bytes, uptime_seconds
      )
      SELECT website_id, last_received_at, $2, $3, $4, $5, $6, $7 FROM accepted RETURNING website_id
    ), expired AS (
      DELETE FROM infrastructure_samples s USING accepted a
      WHERE s.website_id = a.website_id AND s.received_at < a.last_received_at - interval '7 days'
    )
    SELECT EXISTS (SELECT 1 FROM site) AS configured, EXISTS (SELECT 1 FROM saved) AS accepted`,
    [websiteId, sample.cpuPercent, sample.memoryUsedBytes, sample.memoryTotalBytes, sample.diskUsedBytes,
      sample.diskTotalBytes, sample.uptimeSeconds]);
  return result;
}

export async function infrastructureOverview(organizationId: string) {
  const { rows: [server] } = await db.query<Server>(`
    SELECT w.id AS website_id, w.name AS website, w.is_active, s.last_received_at,
      COALESCE(s.last_received_at <= now() - interval '3 minutes', false) AS late
    ${websiteSource}
    LEFT JOIN infrastructure_sources s ON s.website_id = w.id AND s.organization_id = c.organization_id
    WHERE c.organization_id = $1 AND w.id = $2 AND w.archived_at IS NULL`,
    [organizationId, infrastructureWebsiteId()]);
  if (!server) return null;
  const { rows: samples } = await db.query<SampleRow>(`
    SELECT r.received_at, r.cpu_percent, r.memory_used_bytes::float8, r.memory_total_bytes::float8,
      r.disk_used_bytes::float8, r.disk_total_bytes::float8, r.uptime_seconds::float8
    FROM infrastructure_samples r
    JOIN infrastructure_sources s ON s.website_id = r.website_id
    JOIN websites w ON w.id = s.website_id JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
    WHERE s.organization_id = $1 AND c.organization_id = $1 AND s.website_id = $2 AND w.archived_at IS NULL
      AND r.received_at >= now() - interval '7 days'
    ORDER BY r.received_at DESC LIMIT 60`, [organizationId, server.website_id]);
  return { server, samples };
}

export async function infrastructureWebsiteChoices(organizationId: string) {
  const { rows } = await db.query<{ id: string; name: string }>(`
    SELECT w.id, w.name ${websiteSource}
    WHERE c.organization_id = $1 AND w.is_active AND w.archived_at IS NULL ORDER BY lower(w.name), w.id`,
    [organizationId]);
  return rows;
}
