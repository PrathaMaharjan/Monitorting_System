import { setTimeout as delay } from "node:timers/promises";
import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import nodemailer from "nodemailer";
import type { Pool } from "pg";

const queueName = "incident-email";
const maxAttempts = 5;
type Provider = { transport: ReturnType<typeof nodemailer.createTransport>; sender: string };
type Delivery = {
  id: string; recipient: string; subject: string; body: string; sender: string;
  attempt_count: number; lease_token: string;
};
type Result =
  | { providerId: string }
  | { error: string; retryable: boolean };

const queuedAlert = "(d.incident_event_id IS NOT NULL OR d.ssl_monitor_id IS NOT NULL OR d.domain_monitor_id IS NOT NULL)";
const eligible = `n.is_enabled AND n.configuration->>'recipient' = d.recipient AND (
  (d.ssl_monitor_id IS NOT NULL AND n.configuration->'sslExpiry' = 'true'::jsonb AND EXISTS (
    SELECT 1 FROM monitors m JOIN websites w ON w.id = m.website_id
    WHERE m.id = d.ssl_monitor_id AND m.is_enabled AND m.archived_at IS NULL
      AND w.is_active AND w.archived_at IS NULL AND w.base_url = m.target_url
      AND m.ssl_expires_at = d.ssl_expires_at AND d.ssl_expires_at > now()
  )) OR (d.domain_monitor_id IS NOT NULL AND n.configuration->'domainExpiry' = 'true'::jsonb
    AND d.domain_expires_at > now() AND d.domain_expires_at = (
      SELECT m.domain_expires_at FROM monitors m JOIN websites w ON w.id = m.website_id
      JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
      WHERE m.type = 'domain' AND m.is_enabled AND m.archived_at IS NULL AND w.is_active AND w.archived_at IS NULL
        AND m.target_url = w.base_url AND m.registered_domain = d.domain_name
        AND c.organization_id = n.organization_id
      ORDER BY m.last_checked_at DESC NULLS LAST, m.id LIMIT 1
  )) OR EXISTS (
    SELECT 1 FROM incident_events e JOIN incidents i ON i.id = e.incident_id
    WHERE e.id = d.incident_event_id AND i.id = d.incident_id
      AND n.configuration->(CASE e.event_type WHEN 'opened' THEN 'downtime' WHEN 'recovered' THEN 'recovery' END) = 'true'::jsonb
      AND CASE n.configuration->>'minimumSeverity'
        WHEN 'critical' THEN i.severity = 'critical'
        WHEN 'warning' THEN i.severity IN ('warning', 'critical')
        ELSE true END
  ))`;

async function expirePending(db: Pool) {
  await db.query(`UPDATE notification_deliveries d SET status = 'failed', error_message = CASE
    WHEN d.lease_until <= now() THEN 'Delivery outcome unknown after the worker lost its lease.'
    WHEN d.attempt_count >= $1 THEN 'Delivery retry limit reached.' ELSE 'Alert expired before delivery.' END,
    lease_until = NULL, lease_token = NULL
    WHERE d.status = 'pending' AND ${queuedAlert}
      AND (d.lease_until IS NULL OR d.lease_until <= now())
      AND (d.lease_until <= now() OR d.attempt_count >= $1 OR d.created_at < now() - interval '12 hours')`, [maxAttempts]);
  await db.query(`UPDATE notification_deliveries d SET status = 'cancelled', error_message = 'Recipient or preferences changed.',
    lease_until = NULL, lease_token = NULL
    FROM notification_channels n
    WHERE d.channel_id = n.id AND d.status = 'pending' AND ${queuedAlert}
      AND d.lease_until IS NULL AND (${eligible}) IS NOT TRUE`);
}

async function claim(db: Pool, sender: string) {
  const { rows: [item] } = await db.query<Delivery>(`WITH ready AS (
      SELECT d.id FROM notification_deliveries d
      JOIN notification_channels n ON n.id = d.channel_id
      WHERE d.status = 'pending' AND ${queuedAlert} AND d.next_attempt_at <= now() AND d.lease_until IS NULL
        AND d.attempt_count < $2 AND d.created_at >= now() - interval '12 hours' AND ${eligible}
      ORDER BY d.next_attempt_at, d.created_at, d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED
    )
    UPDATE notification_deliveries d SET attempt_count = d.attempt_count + 1, sender = COALESCE(d.sender, $1),
      lease_token = gen_random_uuid(), lease_until = now() + interval '90 seconds'
    FROM ready WHERE d.id = ready.id
    RETURNING d.id, d.recipient, d.subject, d.body, d.sender, d.attempt_count, d.lease_token`, [sender, maxAttempts]);
  return item;
}

async function send(provider: Provider, item: Delivery): Promise<Result> {
  try {
    const info = await provider.transport.sendMail({
      from: item.sender,
      to: item.recipient,
      subject: item.subject,
      text: item.body,
      messageId: `<sitewatch-${item.id}@sitewatch.invalid>`,
    });
    if (info.accepted.length) return { providerId: info.messageId };
    return { error: "The SMTP server did not accept the recipient.", retryable: false };
  } catch (error) {
    if (error && typeof error === "object") {
      if ("responseCode" in error && typeof error.responseCode === "number") {
        const status = error.responseCode;
        return { error: `SMTP server returned ${status}.`, retryable: status >= 400 && status < 500 };
      }
      if ("code" in error) {
        if (error.code === "EDNS" ||
          (error.code === "ETIMEDOUT" && "timeoutType" in error && error.timeoutType === "CONNECT_TIMEOUT")) {
          return { error: "Could not connect to the SMTP server.", retryable: true };
        }
        if (error.code === "ETLS") return { error: "Could not establish a secure SMTP connection.", retryable: false };
      }
    }
    return { error: "SMTP delivery could not be confirmed.", retryable: false };
  }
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
      const seconds = 30 * (2 ** (item.attempt_count - 1));
      await db.query(`UPDATE notification_deliveries SET status = $3, error_message = $4,
        next_attempt_at = now() + make_interval(secs => $5), lease_token = NULL, lease_until = NULL
        WHERE id = $1 AND lease_token = $2`, [item.id, item.lease_token, retry ? "pending" : "failed", result.error, seconds]);
    }
    await delay(550);
  }
}

export function createEmailAlerts(db: Pool, connection: Redis) {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT?.trim() || "587");
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  const sender = process.env.NOTIFICATION_FROM_EMAIL?.trim();
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !user || !pass || !sender) return null;

  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user, pass },
    connectionTimeout: 7000,
    greetingTimeout: 5000,
    socketTimeout: 12000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const queue = new Queue(queueName, { connection });
  const worker = new Worker(queueName, () => processEmailAlerts(db, { transport, sender }), { connection, concurrency: 1 });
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
