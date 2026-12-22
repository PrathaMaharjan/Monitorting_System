import { setTimeout as delay } from "node:timers/promises";
import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Pool } from "pg";

const queueName = "incident-email";
const maxAttempts = 5;
type Provider = { key: string; sender: string };
type Delivery = {
  id: string; recipient: string; subject: string; body: string; sender: string;
  attempt_count: number; lease_token: string;
};
type Result =
  | { providerId: string }
  | { error: string; retryable: boolean; delaySeconds?: number };

const eligible = `n.is_enabled AND n.configuration->>'recipient' = d.recipient
  AND n.configuration->(CASE WHEN e.event_type = 'opened' THEN 'downtime' ELSE 'recovery' END) = 'true'::jsonb
  AND CASE n.configuration->>'minimumSeverity'
    WHEN 'critical' THEN i.severity = 'critical'
    WHEN 'warning' THEN i.severity IN ('warning', 'critical')
    ELSE true END`;

async function expirePending(db: Pool) {
  await db.query(`UPDATE notification_deliveries d SET status = 'failed', error_message = CASE
    WHEN d.attempt_count >= $1 THEN 'Delivery retry limit reached.' ELSE 'Alert expired before delivery.' END,
    lease_until = NULL, lease_token = NULL
    WHERE d.status = 'pending' AND d.incident_event_id IS NOT NULL
      AND (d.lease_until IS NULL OR d.lease_until <= now())
      AND (d.attempt_count >= $1 OR d.created_at < now() - interval '12 hours')`, [maxAttempts]);
  await db.query(`UPDATE notification_deliveries d SET status = 'cancelled', error_message = 'Recipient or preferences changed.',
    lease_until = NULL, lease_token = NULL
    FROM notification_channels n, incident_events e, incidents i
    WHERE d.channel_id = n.id AND e.id = d.incident_event_id AND i.id = d.incident_id AND d.status = 'pending'
      AND (d.lease_until IS NULL OR d.lease_until <= now()) AND (${eligible}) IS NOT TRUE`);
}

async function claim(db: Pool, sender: string) {
  const { rows: [item] } = await db.query<Delivery>(`WITH ready AS (
      SELECT d.id FROM notification_deliveries d
      JOIN notification_channels n ON n.id = d.channel_id JOIN incident_events e ON e.id = d.incident_event_id
      JOIN incidents i ON i.id = d.incident_id
      WHERE d.status = 'pending' AND d.next_attempt_at <= now() AND (d.lease_until IS NULL OR d.lease_until <= now())
        AND d.attempt_count < $2 AND d.created_at >= now() - interval '12 hours' AND ${eligible}
      ORDER BY d.next_attempt_at, d.created_at, d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED
    )
    UPDATE notification_deliveries d SET attempt_count = d.attempt_count + 1, sender = COALESCE(d.sender, $1),
      lease_token = gen_random_uuid(), lease_until = now() + interval '30 seconds'
    FROM ready WHERE d.id = ready.id
    RETURNING d.id, d.recipient, d.subject, d.body, d.sender, d.attempt_count, d.lease_token`, [sender, maxAttempts]);
  return item;
}

async function send(provider: Provider, item: Delivery): Promise<Result> {
  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${provider.key}`, "Content-Type": "application/json",
        "Idempotency-Key": `sitewatch-alert/${item.id}`,
      },
      body: JSON.stringify({ from: item.sender, to: [item.recipient], subject: item.subject, text: item.body }),
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
  } catch {
    return { error: "Email provider could not be reached.", retryable: true };
  }
  if (!response.ok) {
    const header = response.headers.get("retry-after");
    const numeric = Number(header);
    const retryAfter = header && !Number.isFinite(numeric) ? (Date.parse(header) - Date.now()) / 1000 : numeric;
    await response.body?.cancel().catch(() => {});
    return { error: `Email provider returned HTTP ${response.status}.`,
      retryable: [408, 409, 429].includes(response.status) || response.status >= 500,
      delaySeconds: Number.isFinite(retryAfter) ? Math.ceil(Math.min(3600, Math.max(0, retryAfter))) : undefined };
  }
  const payload: unknown = await response.json().catch(() => null);
  if (payload && typeof payload === "object" && "id" in payload && typeof payload.id === "string" && payload.id) {
    return { providerId: payload.id };
  }
  return { error: "Email provider did not return a message ID.", retryable: true };
}

export async function processEmailAlerts(db: Pool, provider: Provider) {
  await expirePending(db);
  for (let index = 0; index < 6; index++) {
    const item = await claim(db, provider.sender);
    if (!item) return;
    const result = await send(provider, item);
    if ("providerId" in result) {
      await db.query(`UPDATE notification_deliveries SET status = 'sent', provider_id = $3, sent_at = now(),
        error_message = NULL, lease_token = NULL, lease_until = NULL WHERE id = $1 AND lease_token = $2`,
        [item.id, item.lease_token, result.providerId]);
    } else {
      const retry = result.retryable && item.attempt_count < maxAttempts;
      const seconds = Math.max(30 * (2 ** (item.attempt_count - 1)), result.delaySeconds ?? 0);
      await db.query(`UPDATE notification_deliveries SET status = $3, error_message = $4,
        next_attempt_at = now() + make_interval(secs => $5), lease_token = NULL, lease_until = NULL
        WHERE id = $1 AND lease_token = $2`, [item.id, item.lease_token, retry ? "pending" : "failed", result.error, seconds]);
    }
    await delay(550);
  }
}

export function createEmailAlerts(db: Pool, connection: Redis) {
  const key = process.env.RESEND_API_KEY?.trim();
  const sender = process.env.NOTIFICATION_FROM_EMAIL?.trim();
  if (!key || !sender) return null;
  const queue = new Queue(queueName, { connection });
  const worker = new Worker(queueName, () => processEmailAlerts(db, { key, sender }), { connection, concurrency: 1 });
  queue.on("error", (error) => console.error("Email alert queue:", error.message));
  worker.on("error", (error) => console.error("Email alert worker:", error.message));
  worker.on("failed", (job, error) => console.error(`Email drain job ${job?.id} failed: ${error.message}`));
  return {
    register: () => queue.upsertJobScheduler("drain-incident-email", { every: 10_000 }, {
      name: "deliver", data: {}, opts: { removeOnComplete: 20, removeOnFail: 20 },
    }),
    async close() { await worker.close(); await queue.close(); },
  };
}
