import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { cookieName, tokenHash } from "@/lib/auth";
import { db } from "@/lib/db";

export async function POST() {
  const token = (await cookies()).get(cookieName)?.value;
  if (token) await db.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash(token)]);
  const response = NextResponse.json({ ok: true });
  response.cookies.delete(cookieName);
  return response;
}
