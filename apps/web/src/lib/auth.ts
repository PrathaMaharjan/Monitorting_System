import { createHash, randomBytes, timingSafeEqual, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { db } from "./db";

const scrypt = promisify(scryptCallback);
export const cookieName = "monitor_session";
export const sessionAge = 7 * 24 * 60 * 60;

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [algorithm, salt, expectedHex] = stored.split(":");
  if (algorithm !== "scrypt" || !salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, "hex");
  if (expected.length !== 64) return false;
  const actual = (await scrypt(password, Buffer.from(salt, "hex"), 64)) as Buffer;
  return timingSafeEqual(actual, expected);
}

export function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function currentUser() {
  const token = (await cookies()).get(cookieName)?.value;
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const result = await db.query(`SELECT u.id, u.name, u.email, m.organization_id, m.role
    FROM sessions s JOIN users u ON u.id = s.user_id
    JOIN organization_members m ON m.user_id = u.id
    WHERE s.token_hash = $1 AND s.expires_at > now() AND u.is_active`, [tokenHash(token)]);
  return result.rows[0] ?? null;
}
