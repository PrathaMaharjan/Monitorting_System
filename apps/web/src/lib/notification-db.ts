import { db } from "@/lib/db";

export type Channel = { id: string; recipient: string; downtime: boolean; recovery: boolean; ssl_expiry: boolean; domain_expiry: boolean; is_enabled: boolean; minimum_severity: string };
export type DeliveryRow = {
  id: string; recipient: string | null; event_type: string | null; status: "pending" | "sent" | "failed" | "cancelled";
  error_message: string | null; title: string; created_at: Date; sent_at: Date | null;
};

export async function notificationSettings(organization: string) {
  const [channels, deliveries] = await Promise.all([
    db.query<Channel>(`SELECT id, configuration->>'recipient' AS recipient,
      (configuration->'downtime' = 'true'::jsonb) AS downtime, (configuration->'recovery' = 'true'::jsonb) AS recovery,
      (configuration->'sslExpiry' = 'true'::jsonb) IS TRUE AS ssl_expiry,
      (configuration->'domainExpiry' = 'true'::jsonb) IS TRUE AS domain_expiry,
      COALESCE(configuration->>'minimumSeverity', 'all') AS minimum_severity, is_enabled
      FROM notification_channels WHERE organization_id = $1 AND channel_type = 'email' AND configuration ? 'recipient'
      ORDER BY lower(configuration->>'recipient'), id`, [organization]),
    db.query<DeliveryRow>(`SELECT d.id, d.recipient,
      CASE WHEN d.domain_monitor_id IS NOT NULL THEN 'domain_expiry'
        WHEN d.ssl_monitor_id IS NOT NULL THEN 'ssl_expiry' ELSE e.event_type END AS event_type,
      d.status, d.error_message, d.created_at, d.sent_at, COALESCE(i.title, d.domain_name, w.name, 'SSL certificate') AS title
      FROM notification_deliveries d JOIN notification_channels n ON n.id = d.channel_id
      LEFT JOIN incidents i ON i.id = d.incident_id LEFT JOIN incident_events e ON e.id = d.incident_event_id
      LEFT JOIN monitors m ON m.id = d.ssl_monitor_id LEFT JOIN websites w ON w.id = m.website_id
      WHERE n.organization_id = $1 ORDER BY d.created_at DESC, d.id LIMIT 50`, [organization]),
  ]);
  return { channels: channels.rows, deliveries: deliveries.rows };
}

export function parseChannel(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const fields = body as Record<string, unknown>;
  const recipient = typeof fields.recipient === "string" ? fields.recipient.trim().toLowerCase() : "";
  const minimumSeverity = fields.minimumSeverity ?? "all";
  const sslExpiry = fields.sslExpiry ?? false;
  const domainExpiry = fields.domainExpiry ?? false;
  if (!recipient || recipient.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(recipient)
      || typeof fields.downtime !== "boolean" || typeof fields.recovery !== "boolean" || typeof fields.enabled !== "boolean"
      || typeof sslExpiry !== "boolean" || typeof domainExpiry !== "boolean"
      || (minimumSeverity !== "all" && minimumSeverity !== "warning" && minimumSeverity !== "critical")
      || (fields.enabled && !fields.downtime && !fields.recovery && !sslExpiry && !domainExpiry)) return null;
  return { recipient, downtime: fields.downtime, recovery: fields.recovery, sslExpiry, domainExpiry, enabled: fields.enabled, minimumSeverity };
}

export async function saveChannel(organization: string, actor: string, input: NonNullable<ReturnType<typeof parseChannel>>, id?: string) {
  const config = JSON.stringify({ recipient: input.recipient, downtime: input.downtime,
    recovery: input.recovery, sslExpiry: input.sslExpiry, domainExpiry: input.domainExpiry, minimumSeverity: input.minimumSeverity });
  const statement = id
    ? "UPDATE notification_channels SET configuration = $3, is_enabled = $4 WHERE organization_id = $1 AND channel_type = 'email' AND id = $5"
    : "INSERT INTO notification_channels (organization_id, channel_type, configuration, is_enabled) VALUES ($1, 'email', $3, $4)";
  const result = await db.query<{ id: string }>(`WITH changed AS (${statement} RETURNING id),
    audited AS (INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id)
      SELECT $1, $2, '${id ? "update" : "create"}', 'notification_channel', id FROM changed)
    SELECT id FROM changed`, id ? [organization, actor, config, input.enabled, id] : [organization, actor, config, input.enabled]);
  return result.rows[0]?.id;
}
