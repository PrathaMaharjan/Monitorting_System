import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required");
const url = new URL(connectionString);
url.searchParams.set("sslmode", "verify-full");
const client = new pg.Client({
  connectionString: url.toString(),
  enableChannelBinding: true,
  connectionTimeoutMillis: 15000,
});
const directory = fileURLToPath(new URL("./migrations/", import.meta.url));
const applied: string[] = [];

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout = '15s'");
  // Use a separate key from the old session lock, which can outlive a pooled client.
  await client.query("SELECT pg_advisory_xact_lock(773462020)");
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    checksum text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);

  for (const name of readdirSync(directory).filter((file) => /^\d+_[a-z0-9_]+\.sql$/.test(file)).sort()) {
    const sql = readFileSync(new URL(`./migrations/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const existing = await client.query("SELECT checksum FROM schema_migrations WHERE name = $1", [name]);
    if (existing.rows.length) {
      // Accept the legacy checksum from Git checkouts with Windows line endings.
      const windowsChecksum = createHash("sha256").update(sql.replace(/\n/g, "\r\n")).digest("hex");
      if (![checksum, windowsChecksum].includes(existing.rows[0].checksum)) {
        throw new Error(`Migration changed after application: ${name}`);
      }
      console.log(`Already applied ${name}`);
      continue;
    }

    await client.query(sql);
    await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
    applied.push(name);
  }
  await client.query("COMMIT");
  for (const name of applied) console.log(`Applied ${name}`);
} finally {
  // Ending a connection rolls back any still-open transaction and releases its lock.
  await client.end();
}
