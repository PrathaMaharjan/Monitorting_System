import { createHash } from "node:crypto";
import { db } from "./db";

const maxAttempts = 5;
const windowSeconds = 60;

export async function reserveLoginAttempt(email: string) {
  const key = createHash("sha256").update(email).digest("hex");
  const { rows: [reservation] } = await db.query<{
    attempts: number;
    expires_at: string;
    retry_after: number;
  }>(`INSERT INTO login_attempts (email_hash, attempts, expires_at)
    VALUES ($1, 1, statement_timestamp() + make_interval(secs => $2))
    ON CONFLICT (email_hash) DO UPDATE SET
      attempts = CASE WHEN login_attempts.expires_at <= statement_timestamp() THEN 1
        ELSE LEAST(login_attempts.attempts + 1, $3::integer + 1) END,
      expires_at = CASE WHEN login_attempts.expires_at <= statement_timestamp()
        THEN EXCLUDED.expires_at ELSE login_attempts.expires_at END
    RETURNING attempts, expires_at::text,
      GREATEST(1, ceil(extract(epoch FROM expires_at - clock_timestamp())))::integer AS retry_after`,
    [key, windowSeconds, maxAttempts]);

  if (reservation.attempts === 1) {
    await db.query(`DELETE FROM login_attempts WHERE email_hash IN (
      SELECT email_hash FROM login_attempts WHERE expires_at <= statement_timestamp()
      ORDER BY expires_at LIMIT 25 FOR UPDATE SKIP LOCKED
    )`);
  }

  return { key, ...reservation, allowed: reservation.attempts <= maxAttempts };
}

export async function clearLoginAttempt(reservation: Awaited<ReturnType<typeof reserveLoginAttempt>>) {
  // Keep attempts that arrived after this request reserved its slot.
  await db.query(`DELETE FROM login_attempts
    WHERE email_hash = $1 AND attempts = $2 AND expires_at = $3`,
    [reservation.key, reservation.attempts, reservation.expires_at]);
}
