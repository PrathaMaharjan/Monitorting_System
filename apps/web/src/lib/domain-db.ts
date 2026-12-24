import { db } from "@/lib/db";

const scope = `FROM monitors m
  JOIN websites w ON w.id = m.website_id
  JOIN projects p ON p.id = w.project_id
  JOIN clients c ON c.id = p.client_id
  WHERE c.organization_id = $1 AND m.type = 'domain' AND m.archived_at IS NULL
    AND w.archived_at IS NULL AND m.target_url = w.base_url`;

export async function saveDomainExpiry(organization: string, monitor: string, actor: string, date: string | null, registrar: string | null) {
  const change = date === null
    ? `DELETE FROM domain_expiry_overrides o USING selected s
      WHERE o.organization_id = $1 AND o.domain_name = s.registered_domain RETURNING o.domain_name`
    : `INSERT INTO domain_expiry_overrides (organization_id, domain_name, expires_at, registrar)
      SELECT $1, registered_domain, $4::timestamptz, $5 FROM selected
      ON CONFLICT (organization_id, domain_name) DO UPDATE SET expires_at = EXCLUDED.expires_at, registrar = EXCLUDED.registrar
      RETURNING domain_name`;
  const { rows: [row] } = await db.query<{ found: boolean }>(`WITH selected AS (
      SELECT m.registered_domain ${scope} AND m.id = $2 AND m.registered_domain IS NOT NULL
    ), changed AS (${change}), reset AS (
      UPDATE monitors SET updated_at = clock_timestamp(), domain_expires_at = NULL, next_check_at = NULL,
        last_checked_at = NULL, last_status = NULL
      WHERE id IN (SELECT m.id ${scope} AND m.registered_domain IN (SELECT domain_name FROM changed))
    ), audited AS (
      INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id)
      SELECT $1, $3, '${date === null ? "delete" : "update"}', 'domain_expiry_override', $2 FROM changed
    )
    SELECT EXISTS(SELECT 1 FROM selected) AS found`,
    date === null ? [organization, monitor, actor] : [organization, monitor, actor, date, registrar]);
  return row.found;
}
