import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import pg from "pg";

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const name = process.env.ADMIN_NAME?.trim();
const password = process.env.ADMIN_PASSWORD;
const organization = process.env.ORG_NAME?.trim();
if (!email || !name || !password || password.length < 12 || !organization || !process.env.DATABASE_URL) {
  throw new Error("Set ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD (12+ characters), ORG_NAME and DATABASE_URL");
}
const url = new URL(process.env.DATABASE_URL);
url.searchParams.set("sslmode", "verify-full");
const db = new pg.Client({ connectionString: url.toString(), enableChannelBinding: true });
const scrypt = promisify(scryptCallback);
const salt = randomBytes(16);
const hash = (await scrypt(password, salt, 64)) as Buffer;
await db.connect();
try {
  await db.query("BEGIN");
  const existing = await db.query("SELECT count(*)::int AS count FROM organization_members");
  if (existing.rows[0].count !== 0) throw new Error("Administrator already bootstrapped");
  const org = await db.query("INSERT INTO organizations (name) VALUES ($1) RETURNING id", [organization]);
  const user = await db.query("INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id", [name, email, `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`]);
  await db.query("INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'administrator')", [org.rows[0].id, user.rows[0].id]);
  await db.query("COMMIT");
  console.log("Administrator created");
} catch (error) {
  await db.query("ROLLBACK");
  throw error;
} finally {
  await db.end();
}
