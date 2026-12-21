import { db } from "@/lib/db";
import { environments, parents, providers, pageSize, validId, type CatalogKind, type CatalogRecord } from "./catalog";

const scope = {
  clients: "FROM clients item WHERE item.organization_id = $1",
  projects: "FROM projects item JOIN clients parent ON parent.id = item.client_id WHERE parent.organization_id = $1",
  websites: "FROM websites item JOIN projects parent ON parent.id = item.project_id JOIN clients c ON c.id = parent.client_id WHERE c.organization_id = $1 AND item.archived_at IS NULL",
};
const displayColumns = {
  clients: "item.contact_email, item.contact_phone",
  projects: "item.client_id AS parent_id, parent.name AS parent_name",
  websites: "item.project_id AS parent_id, parent.name AS parent_name, item.base_url, item.hosting_provider, item.environment, item.is_active, item.http_interval_seconds, item.http_timeout_ms, item.http_expected_status",
};
const writable = {
  clients: ["name", "description", "contact_email", "contact_phone"],
  projects: ["name", "description"],
  websites: ["name", "description", "base_url", "hosting_provider", "environment", "is_active", "http_interval_seconds", "http_timeout_ms", "http_expected_status"],
};
const foreignKey = { projects: "client_id", websites: "project_id" } as const;

export async function listCatalog(kind: CatalogKind, organization: string, page = 1, id?: string) {
  const query = `SELECT item.id, item.name, item.description, ${displayColumns[kind]} ${scope[kind]}`;
  if (id) return (await db.query<CatalogRecord>(query + " AND item.id = $2", [organization, id])).rows;
  return (await db.query<CatalogRecord>(query + " ORDER BY lower(item.name), item.id LIMIT $2 OFFSET $3", [
    organization, pageSize + 1, (page - 1) * pageSize,
  ])).rows;
}

export async function listParents(kind: CatalogKind, organization: string) {
  return (await db.query<{ id: string; name: string }>(
    `SELECT item.id, item.name ${scope[kind]} ORDER BY lower(item.name), item.id`, [organization],
  )).rows;
}

type Value = string | number | number[] | boolean | null;
type Input = { values: Value[]; parentId?: string };

export function parseCatalog(kind: CatalogKind, body: unknown, updating = false): Input | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const fields = body as Record<string, unknown>;
  const name = typeof fields.name === "string" ? fields.name.trim() : "";
  const description = fields.description ?? "";
  if (!name || name.length > 200 || typeof description !== "string" || description.length > 2000) return null;
  if (kind !== "clients" && !validId(fields.parent_id)) return null;
  const values: Value[] = [name, description.trim() || null];

  if (kind === "clients") {
    const email = fields.contact_email ?? "";
    const phone = fields.contact_phone ?? "";
    if (typeof email !== "string" || email.length > 320 ||
        (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) ||
        typeof phone !== "string" || phone.length > 60) return null;
    values.push(email.trim() || null, phone.trim() || null);
  }

  if (kind === "websites") {
    const provider = fields.hosting_provider ?? "other";
    const environment = fields.environment ?? "production";
    const active = fields.is_active ?? true;
    if (typeof fields.base_url !== "string" || fields.base_url.length > 2048 ||
        !providers.some((option) => option === provider) || !environments.some((option) => option === environment) ||
        typeof active !== "boolean") return null;
    let url: URL;
    try { url = new URL(fields.base_url.trim()); } catch { return null; }
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password || url.hash) return null;
    const interval = fields.http_interval_seconds ?? 60;
    const timeout = fields.http_timeout_ms ?? 5000;
    const codes = fields.http_expected_status ?? [];
    if (typeof interval !== "number" || !Number.isInteger(interval) || interval < 30 || interval > 3600 ||
        typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < 1000 || timeout > 15000 ||
        !Array.isArray(codes) || codes.length > 20 ||
        !codes.every((code): code is number => typeof code === "number" && Number.isInteger(code) && code >= 100 && code <= 599)) return null;
    values.push(url.href, String(provider), String(environment), active,
      updating && fields.http_interval_seconds == null ? null : interval,
      updating && fields.http_timeout_ms == null ? null : timeout,
      updating && fields.http_expected_status == null ? null : [...new Set(codes)]);
  }
  return { values, parentId: validId(fields.parent_id) ? fields.parent_id : undefined };
}

type Change = { action: "create"; input: Input } | { action: "update"; id: string; input: Input } | { action: "delete"; id: string };

export async function changeCatalog(kind: CatalogKind, organization: string, actor: string, change: Change) {
  const fields = writable[kind];
  const args: Value[] = [organization, actor];
  let sql: string;

  // SQL identifiers come from the fixed maps above. Request values are parameters.
  if (change.action === "create") {
    args.push(...change.input.values);
    const values = fields.map((_, index) => `$${index + 3}`).join(", ");
    if (kind === "clients") {
      sql = `INSERT INTO clients (organization_id, ${fields.join(", ")}) VALUES ($1, ${values})`;
    } else {
      args.push(change.input.parentId ?? null);
      sql = `INSERT INTO ${kind} (${foreignKey[kind]}, ${fields.join(", ")})
        SELECT item.id, ${values} ${scope[parents[kind]]} AND item.id = $${args.length}`;
    }
  } else {
    args.push(change.id);
    const visible = kind === "websites" ? " AND archived_at IS NULL" : "";
    const match = `WHERE id IN (SELECT item.id ${scope[kind]} AND item.id = $3)${visible}`;
    if (change.action === "delete") {
      sql = kind === "websites"
        ? `UPDATE websites SET archived_at = now(), is_active = false, updated_at = now() ${match}`
        : `DELETE FROM ${kind} ${match}`;
    } else {
      args.push(...change.input.values);
      const assignments = fields.map((field, index) => {
        const parameter = "$" + (index + 4);
        return field.startsWith("http_") ? `${field} = COALESCE(${parameter}, ${field})` : `${field} = ${parameter}`;
      });
      let parentCheck = "";
      if (kind !== "clients") {
        args.push(change.input.parentId ?? null);
        assignments.push(`${foreignKey[kind]} = $${args.length}`);
        parentCheck = `AND EXISTS (SELECT 1 ${scope[parents[kind]]} AND item.id = $${args.length})`;
      }
      sql = `UPDATE ${kind} SET ${assignments.join(", ")}, updated_at = now() ${match} ${parentCheck}`;
    }
  }

  const actionParam = "$" + (args.length + 1);
  const entityParam = "$" + (args.length + 2);
  const { rows } = await db.query<{ id: string }>(`WITH changed AS (${sql} RETURNING id),
    audited AS (
      INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id)
      SELECT $1, $2, ${actionParam}, ${entityParam}, id FROM changed
    ) SELECT id FROM changed`,
    [...args, kind === "websites" && change.action === "delete" ? "archive" : change.action, kind.slice(0, -1)]);
  return rows[0]?.id;
}
