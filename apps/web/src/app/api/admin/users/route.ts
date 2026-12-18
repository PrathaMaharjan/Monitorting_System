import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hashPassword, type Role } from "@/lib/auth";
import { requireRole } from "@/lib/authorize";

const roles: Role[] = ["administrator", "manager", "developer", "viewer"];

export async function GET() {
  const { user, error } = await requireRole(["administrator"]);
  if (error) return error;
  const result = await db.query(`SELECT u.id, u.name, u.email, u.is_active, m.role
    FROM organization_members m JOIN users u ON u.id = m.user_id
    WHERE m.organization_id = $1 ORDER BY u.name, u.id`, [user!.organization_id]);
  return NextResponse.json({ users: result.rows });
}

export async function POST(request: Request) {
  const { user, error } = await requireRole(["administrator"]);
  if (error) return error;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { name, email, password, role } = body as Record<string, unknown>;
  if (typeof name !== "string" || !name.trim() || name.length > 200 ||
      typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320 ||
      typeof password !== "string" || password.length < 12 || password.length > 1024 ||
      typeof role !== "string" || !roles.includes(role as Role)) {
    return NextResponse.json({ error: "Invalid user details" }, { status: 400 });
  }

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query("SELECT id FROM users WHERE lower(email) = lower($1)", [email.trim()]);
    if (existing.rows.length) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Email already exists" }, { status: 409 });
    }
    const hash = await hashPassword(password);
    const created = (await client.query("INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id", [name.trim(), email.trim().toLowerCase(), hash])).rows[0];
    const membership = await client.query("INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING user_id", [user!.organization_id, created.id, role]);
    if (!membership.rows.length) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "User already belongs to this organization" }, { status: 409 });
    }
    await client.query(`INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id, metadata)
      VALUES ($1, $2, 'user.created', 'user', $3, $4)`, [user!.organization_id, user!.id, created.id, { role }]);
    await client.query("COMMIT");
    return NextResponse.json({ id: created.id, name: name.trim(), email: email.trim().toLowerCase(), role }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") return NextResponse.json({ error: "Email already exists" }, { status: 409 });
    throw error;
  } finally {
    client.release();
  }
}
