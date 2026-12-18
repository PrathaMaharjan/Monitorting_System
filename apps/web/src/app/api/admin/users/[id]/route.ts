import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/authorize";
import type { Role } from "@/lib/auth";

const roles: Role[] = ["administrator", "manager", "developer", "viewer"];

export async function PATCH(request: Request, context: RouteContext<"/api/admin/users/[id]">) {
  const { user, error } = await requireRole(["administrator"]);
  if (error) return error;
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }); }
  const role = body && typeof body === "object" ? (body as Record<string, unknown>).role : null;
  if (typeof role !== "string" || !roles.includes(role as Role)) return NextResponse.json({ error: "Invalid role" }, { status: 400 });
  if (id === user!.id) return NextResponse.json({ error: "You cannot change your own role" }, { status: 409 });

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT id FROM organizations WHERE id = $1 FOR UPDATE", [user!.organization_id]);
    const result = await client.query("UPDATE organization_members SET role = $1 WHERE organization_id = $2 AND user_id = $3 RETURNING user_id", [role, user!.organization_id, id]);
    if (!result.rows.length) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    await client.query(`INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id, metadata)
      VALUES ($1, $2, 'user.role_changed', 'user', $3, $4)`, [user!.organization_id, user!.id, id, { role }]);
    await client.query("COMMIT");
    return NextResponse.json({ id, role });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
