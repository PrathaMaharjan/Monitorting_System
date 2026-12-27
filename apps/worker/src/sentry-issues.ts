import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Pool } from "pg";

const queueName = "sentry-issues";
const syncInterval = 5 * 60_000;
const issueLimit = 50;
const responseLimit = 4 * 1024 * 1024;
const apiHosts = { us: "https://us.sentry.io", de: "https://de.sentry.io" } as const;

type Region = keyof typeof apiHosts;
type Settings = { token: string; websiteId: string; organization: string; project: string; region: Region };
type Issue = {
  id: string;
  shortId: string;
  title: string;
  level: string | null;
  count: number | null;
  lastSeen: string | null;
  url: string | null;
};
type SyncResult = { issues: Issue[]; error?: never; retryAfter?: never } |
  { issues?: never; error: string; retryAfter?: Date };

function settings(env: NodeJS.ProcessEnv): Settings | null {
  const token = env.SENTRY_AUTH_TOKEN?.trim();
  const websiteId = env.SENTRY_WEBSITE_ID?.trim();
  const organization = env.SENTRY_ORG?.trim();
  const project = env.SENTRY_PROJECT?.trim();
  const region = env.SENTRY_REGION?.trim().toLowerCase() || "us";
  const slug = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
  if (!token || /\s/.test(token) || !websiteId ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(websiteId) ||
    !organization || !slug.test(organization) || !project || !slug.test(project) ||
    (region !== "us" && region !== "de")) return null;
  return { token, websiteId, organization, project, region };
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown, limit: number) =>
  typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, limit) || null : null;

function issueUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.port && !url.username && !url.password &&
      (url.hostname === "sentry.io" || url.hostname.endsWith(".sentry.io"))) return url.href;
  } catch {
    return null;
  }
  return null;
}

function normalizeIssue(value: unknown, project: string): Issue | null {
  const row = asRecord(value);
  const source = asRecord(row?.project);
  if (!row || (source?.id !== project && source?.slug !== project) ||
    typeof row.id !== "string" || !/^\d{1,32}$/.test(row.id)) return null;
  const count = typeof row.count === "number" || (typeof row.count === "string" && /^\d+$/.test(row.count))
    ? Number(row.count) : NaN;
  const timestamp = typeof row.lastSeen === "string" ? Date.parse(row.lastSeen) : NaN;
  return {
    id: row.id,
    shortId: text(row.shortId, 80) ?? row.id,
    title: text(row.title, 400) ?? "Untitled issue",
    level: text(row.level, 32),
    count: Number.isSafeInteger(count) && count >= 0 ? count : null,
    lastSeen: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
    url: issueUrl(row.permalink),
  };
}

async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing Sentry response body.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > responseLimit) {
        await reader.cancel();
        throw new Error("Sentry response exceeds the size limit.");
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } finally {
    reader.releaseLock();
  }
}

function retryTime(header: string | null) {
  const now = Date.now();
  const requested = header && /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header ?? "");
  return new Date(Math.min(now + 86_400_000, Math.max(now + syncInterval, Number.isFinite(requested) ? requested : 0)));
}

async function loadIssues(config: Settings): Promise<SyncResult> {
  const url = new URL(`/api/0/organizations/${encodeURIComponent(config.organization)}/issues/`, apiHosts[config.region]);
  url.search = new URLSearchParams({ project: config.project, query: "is:unresolved", statsPeriod: "14d",
    sort: "date", limit: String(issueLimit), collapse: "stats" }).toString();
  let response: Response;
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${config.token}`, Accept: "application/json" },
      redirect: "error", signal: AbortSignal.timeout(12_000) });
  } catch {
    return { error: "Could not connect to the configured Sentry region." };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 429) return { error: "Sentry rate-limited this sync.", retryAfter: retryTime(response.headers.get("retry-after")) };
    if (response.status === 401 || response.status === 403) {
      return { error: `Sentry denied access (HTTP ${response.status}). Check the token and its issue read permissions.` };
    }
    if (response.status === 404) return { error: "Sentry could not find this organization or project. Check the slugs and region." };
    return { error: `Sentry returned HTTP ${response.status}.` };
  }
  try {
    const body = await readJson(response);
    if (!Array.isArray(body)) return { error: "Sentry returned an unexpected issue response." };
    const issues = new Map<string, Issue>();
    for (const item of body.slice(0, issueLimit)) {
      const issue = normalizeIssue(item, config.project);
      if (issue && !issues.has(issue.id)) issues.set(issue.id, issue);
    }
    return { issues: [...issues.values()] };
  } catch {
    return { error: "Could not read the Sentry issue response." };
  }
}

const target = `FROM websites w JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
  WHERE w.id = $1 AND w.is_active AND w.archived_at IS NULL`;
const sameProject = `(saved.sentry_region, saved.sentry_organization, saved.sentry_project)
  = (EXCLUDED.sentry_region, EXCLUDED.sentry_organization, EXCLUDED.sentry_project)`;

export async function syncSentryIssues(db: Pool, config: Settings) {
  const { rows: [site] } = await db.query<{ organization_id: string; cooling_down: boolean }>(`
    SELECT c.organization_id, EXISTS (SELECT 1 FROM sentry_issue_snapshots s
      WHERE s.website_id = w.id AND s.organization_id = c.organization_id AND
        (s.sentry_region, s.sentry_organization, s.sentry_project) = ($2, $3, $4) AND s.retry_after > now()) AS cooling_down
    ${target}`, [config.websiteId, config.region, config.organization, config.project]);
  if (!site) return false;
  if (site.cooling_down) return true;

  const result = await loadIssues(config);
  await db.query(`INSERT INTO sentry_issue_snapshots AS saved (
      website_id, organization_id, sentry_region, sentry_organization, sentry_project,
      issues, last_attempt_at, last_synced_at, retry_after, error_message
    )
    SELECT w.id, c.organization_id, $2, $3, $4, $5::jsonb, now(),
      CASE WHEN $6::text IS NULL THEN now() END, $7, $6
    ${target} AND c.organization_id = $8
    ON CONFLICT (website_id) DO UPDATE SET
      sentry_region = EXCLUDED.sentry_region, sentry_organization = EXCLUDED.sentry_organization,
      sentry_project = EXCLUDED.sentry_project, last_attempt_at = EXCLUDED.last_attempt_at,
      issues = CASE WHEN EXCLUDED.error_message IS NOT NULL AND ${sameProject} THEN saved.issues ELSE EXCLUDED.issues END,
      last_synced_at = CASE WHEN EXCLUDED.error_message IS NOT NULL AND ${sameProject} THEN saved.last_synced_at ELSE EXCLUDED.last_synced_at END,
      retry_after = EXCLUDED.retry_after, error_message = EXCLUDED.error_message
    WHERE saved.organization_id = EXCLUDED.organization_id`,
    [config.websiteId, config.region, config.organization, config.project, JSON.stringify(result.issues ?? []),
      result.error ?? null, result.retryAfter ?? null, site.organization_id]);
  return true;
}

export function createSentrySync(db: Pool, connection: Redis) {
  const config = settings(process.env);
  if (!config) return null;

  const queue = new Queue(queueName, { connection });
  const worker = new Worker(queueName, async () => {
    const found = await syncSentryIssues(db, config);
    if (!found) console.error("Sentry sync skipped. SENTRY_WEBSITE_ID must reference an active website.");
  }, { connection, concurrency: 1 });
  queue.on("error", (error) => console.error("Sentry queue error:", error.name));
  worker.on("error", (error) => console.error("Sentry worker error:", error.name));
  worker.on("failed", (_job, error) => console.error("Sentry sync failed:", error.name));
  return {
    register: () => queue.upsertJobScheduler("sync-sentry-issues", { every: syncInterval }, {
      name: "sync", data: {}, opts: { removeOnComplete: 10, removeOnFail: 10 },
    }),
    async close() { await worker.close(); await queue.close(); },
  };
}
