import { NextResponse } from "next/server";
import { currentUser, type Role } from "./auth";

export async function requireRole(allowed: readonly Role[]) {
  const user = await currentUser();
  if (!user) return { user: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!allowed.includes(user.role)) return { user: null, error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { user, error: null };
}
