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

try {
  await client.connect();
  await client.query("SELECT pg_advisory_lock(773462019)");
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    checksum text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);

  for (const name of readdirSync(directory).filter((file) => /^\d+_[a-z0-9_]+\.sql$/.test(file)).sort()) {
    const sql = readFileSync(new URL(`./migrations/${name}`, import.meta.url), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const existing = await client.query("SELECT checksum FROM schema_migrations WHERE name = $1", [name]);
    if (existing.rows.length) {
      if (existing.rows[0].checksum !== checksum) throw new Error(`Migration changed after application: ${name}`);
      console.log(`Already applied ${name}`);
      continue;
    }

    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
      await client.query("COMMIT");
      console.log(`Applied ${name}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await client.end();
}
