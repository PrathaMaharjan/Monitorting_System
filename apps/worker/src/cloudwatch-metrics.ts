import { CloudWatchClient, GetMetricDataCommand, type MetricDataResult } from "@aws-sdk/client-cloudwatch";
import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Pool } from "pg";

const queueName = "cloudwatch-metrics";
const period = 300;
const pointLimit = 12;
const metrics = [
  { id: "cpu", name: "CPUUtilization", statistic: "Average" },
  { id: "networkIn", name: "NetworkIn", statistic: "Sum" },
  { id: "networkOut", name: "NetworkOut", statistic: "Sum" },
  { id: "statusFailed", name: "StatusCheckFailed", statistic: "Maximum" },
] as const;

type MetricId = typeof metrics[number]["id"];
type Point = { time: string } & Record<MetricId, number | null>;
type Config = { websiteId: string; region: string; instanceId: string };

function settings(env: NodeJS.ProcessEnv): Config | null {
  const websiteId = env.CLOUDWATCH_WEBSITE_ID?.trim();
  const region = env.CLOUDWATCH_REGION?.trim();
  const instanceId = env.CLOUDWATCH_INSTANCE_ID?.trim();
  if (!websiteId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(websiteId) ||
    !region || !/^[a-z]{2}(?:-[a-z0-9]+)+-\d{1,2}$/.test(region) ||
    !instanceId || !/^i-(?:[a-f0-9]{8}|[a-f0-9]{17})$/.test(instanceId)) return null;
  return { websiteId, region, instanceId };
}

function metricPoints(results: MetricDataResult[], start: Date, end: Date) {
  const points = new Map<string, Point>();
  for (const { id } of metrics) {
    const result = results.find(row => row.Id === id);
    if (!result || (result.StatusCode !== "Complete" && result.StatusCode !== "PartialData")) continue;
    for (const [index, timestamp] of (result.Timestamps ?? []).entries()) {
      const value = result.Values?.[index];
      if (!Number.isFinite(timestamp.getTime()) || timestamp < start || timestamp >= end ||
        typeof value !== "number" || !Number.isFinite(value) || value < 0 ||
        (id === "cpu" && value > 100) || (id === "statusFailed" && value !== 0 && value !== 1)) continue;
      const time = timestamp.toISOString();
      const point = points.get(time) ?? { time, cpu: null, networkIn: null, networkOut: null, statusFailed: null };
      point[id] = value;
      points.set(time, point);
    }
  }
  return [...points.values()].sort((a, b) => b.time.localeCompare(a.time)).slice(0, pointLimit);
}

function syncError(error: unknown) {
  const name = error instanceof Error ? error.name : "";
  if (name === "CredentialsProviderError" || name === "ExpiredToken" || name === "UnrecognizedClientException") {
    return "AWS credentials are unavailable or expired. Check the worker’s AWS role or profile.";
  }
  if (name.startsWith("AccessDenied")) return "AWS denied access. Check the cloudwatch:GetMetricData permission.";
  if (name === "AbortError" || name === "TimeoutError") return "The CloudWatch request timed out.";
  if (name.startsWith("Throttl")) return "CloudWatch rate-limited the request.";
  return "Could not retrieve CloudWatch metrics. Check the AWS region and connection.";
}

const target = `FROM websites w JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
  WHERE w.id = $1 AND w.is_active AND w.archived_at IS NULL`;
const sameInstance = "(saved.aws_region, saved.instance_id) = (EXCLUDED.aws_region, EXCLUDED.instance_id)";

export async function syncCloudWatch(db: Pool, config: Config, client: Pick<CloudWatchClient, "send">) {
  const { rows: [site] } = await db.query<{ organization_id: string }>(`SELECT c.organization_id ${target}`, [config.websiteId]);
  if (!site) return false;

  const end = new Date(Math.floor(Date.now() / (period * 1000)) * period * 1000);
  const start = new Date(end.getTime() - pointLimit * period * 1000);
  let points: Point[] = [];
  let error: string | null = null;
  try {
    const result = await client.send(new GetMetricDataCommand({
      StartTime: start,
      EndTime: end,
      ScanBy: "TimestampDescending",
      MetricDataQueries: metrics.map(({ id, name, statistic }) => ({
        Id: id,
        MetricStat: { Metric: { Namespace: "AWS/EC2", MetricName: name, Dimensions: [{ Name: "InstanceId", Value: config.instanceId }] },
          Period: period, Stat: statistic },
        ReturnData: true,
      })),
    }), { abortSignal: AbortSignal.timeout(12_000) });
    const rows = result.MetricDataResults ?? [];
    if (rows.some(row => row.StatusCode === "Forbidden" || row.StatusCode === "InternalError") &&
        !rows.some(row => row.StatusCode === "Complete" || row.StatusCode === "PartialData")) {
      error = "CloudWatch did not return usable results for these metrics.";
    } else {
      points = metricPoints(rows, start, end);
    }
  } catch (failure) {
    error = syncError(failure);
  }

  await db.query(`INSERT INTO cloudwatch_snapshots AS saved (
      website_id, organization_id, aws_region, instance_id, points, last_attempt_at, last_synced_at, error_message
    )
    SELECT w.id, c.organization_id, $2, $3, $4::jsonb, now(), CASE WHEN $5::text IS NULL THEN now() END, $5
    ${target} AND c.organization_id = $6
    ON CONFLICT (website_id) DO UPDATE SET
      aws_region = EXCLUDED.aws_region, instance_id = EXCLUDED.instance_id, last_attempt_at = EXCLUDED.last_attempt_at,
      points = CASE WHEN EXCLUDED.error_message IS NOT NULL AND ${sameInstance} THEN saved.points ELSE EXCLUDED.points END,
      last_synced_at = CASE WHEN EXCLUDED.error_message IS NOT NULL AND ${sameInstance} THEN saved.last_synced_at ELSE EXCLUDED.last_synced_at END,
      error_message = EXCLUDED.error_message
    WHERE saved.organization_id = EXCLUDED.organization_id`,
    [config.websiteId, config.region, config.instanceId, JSON.stringify(points), error, site.organization_id]);
  return true;
}

export function createCloudWatchSync(db: Pool, connection: Redis) {
  const config = settings(process.env);
  if (!config) return null;
  const client = new CloudWatchClient({ region: config.region, maxAttempts: 2 });
  const queue = new Queue(queueName, { connection });
  const worker = new Worker(queueName, async () => {
    if (!await syncCloudWatch(db, config, client)) console.error("CloudWatch sync skipped. CLOUDWATCH_WEBSITE_ID must reference an active website.");
  }, { connection, concurrency: 1 });
  queue.on("error", (error) => console.error("CloudWatch queue error:", error.name));
  worker.on("error", (error) => console.error("CloudWatch worker error:", error.name));
  worker.on("failed", (_job, error) => console.error("CloudWatch sync failed:", error.name));
  return {
    register: () => queue.upsertJobScheduler("sync-cloudwatch-ec2", { every: period * 1000 }, {
      name: "sync", data: {}, opts: { removeOnComplete: 10, removeOnFail: 10 },
    }),
    async close() { await worker.close(); await queue.close(); client.destroy(); },
  };
}
