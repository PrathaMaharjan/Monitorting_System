import { Pool } from "pg";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const connection = new URL(url);
connection.searchParams.set("sslmode", "verify-full");

const globalForDb = globalThis as typeof globalThis & { monitoringPool?: Pool };
export const db = globalForDb.monitoringPool ?? new Pool({
  connectionString: connection.toString(),
  max: 5,
  connectionTimeoutMillis: 10000,
  enableChannelBinding: true,
});
if (process.env.NODE_ENV !== "production") globalForDb.monitoringPool = db;
