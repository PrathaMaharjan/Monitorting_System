import { Pool } from "pg";

export function createDatabasePool() {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error("DATABASE_URL is required");
  const url = new URL(value);
  url.searchParams.set("sslmode", "verify-full");
  const pool = new Pool({ connectionString: url.toString(), enableChannelBinding: true, max: 5, connectionTimeoutMillis: 10000 });
  pool.on("error", (error) => console.error("Worker database connection:", error.name));
  return pool;
}
