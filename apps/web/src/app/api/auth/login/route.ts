import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { cookieName, sessionAge, tokenHash, verifyPassword } from "@/lib/auth";
import { clearLoginAttempt, reserveLoginAttempt } from "@/lib/login-limit";

const fakeHash = "scrypt:3030303030303030303030303030303030303030303030303030303030303030:abfdd81bf7129c0eb2d1a12469d84d24639044a94ce15e6b8fa230aaed3949eaca1910f40f5f90e40ce744bd47bcfd7ef54b3cc73cb2c6a91138b11e84b2d69c";

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { email, password } = body as Record<string, unknown>;
  if (typeof email !== "string" || typeof password !== "string" || email.length > 320 || password.length > 1024) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !password) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const attempt = await reserveLoginAttempt(normalizedEmail);
  if (!attempt.allowed) {
    return NextResponse.json({ error: "Too many sign-in attempts" }, {
      status: 429,
      headers: { "Retry-After": String(attempt.retry_after) },
    });
  }

  const result = await db.query("SELECT id, password_hash FROM users WHERE lower(email) = $1 AND is_active", [normalizedEmail]);
  const valid = await verifyPassword(password, result.rows[0]?.password_hash ?? fakeHash);
  if (!valid || !result.rows.length) return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });

  const membership = await db.query("SELECT organization_id FROM organization_members WHERE user_id = $1 ORDER BY created_at, organization_id LIMIT 1", [result.rows[0].id]);
  if (!membership.rows.length) return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });

  const token = randomBytes(32).toString("hex");
  await db.query("INSERT INTO sessions (user_id, organization_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '7 days')", [result.rows[0].id, membership.rows[0].organization_id, tokenHash(token)]);
  await clearLoginAttempt(attempt);
  const response = NextResponse.json({ ok: true });
  response.cookies.set(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: sessionAge });
  return response;
}
