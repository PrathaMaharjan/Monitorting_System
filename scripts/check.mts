import pg from "pg";
import { Redis } from "ioredis";

async function checkDatabase() {
  const value = process.env.DATABASE_URL?.trim();
  if (!value) throw new Error("Set DATABASE_URL in the root .env");
  const url = new URL(value);
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.hostname.endsWith(".neon.tech") || !url.password || !url.username) {
    throw new Error("Use the connection string from Neon");
  }
  // Enforce certificate verification even if the copied URL uses sslmode=require.
  url.searchParams.set("sslmode", "verify-full");
  const db = new pg.Client({
    connectionString: url.toString(),
    enableChannelBinding: true,
    connectionTimeoutMillis: 15000,
    query_timeout: 5000,
  });
  try {
    await db.connect();
    const { rows } = await db.query("SELECT 1 AS ok");
    if (rows[0]?.ok !== 1) throw new Error();
  } finally {
    await db.end();
  }
}

async function checkRedis() {
  const password = process.env.REDIS_PASSWORD;
  if (!password) throw new Error("Set REDIS_PASSWORD");
  const redis = new Redis({
    host: "127.0.0.1",
    port: Number(process.env.REDIS_PORT ?? 16379),
    password,
    lazyConnect: true,
    retryStrategy: () => null,
    connectTimeout: 5000,
    commandTimeout: 5000,
  });
  redis.on("error", () => {}); // Handle errors through the awaited commands.
  try {
    await redis.connect();
    if (await redis.ping() !== "PONG") throw new Error();
  } finally {
    redis.disconnect();
  }
}

async function check(name: string, test: () => Promise<void>, hint: string) {
  try {
    await test();
    console.log(`${name} OK`);
  } catch {
    // Connection errors can include the URL or password.
    console.error(`${name} failed. ${hint}`);
    process.exitCode = 1;
  }
}

const checks = [
  check("Neon PostgreSQL", checkDatabase, "Check DATABASE_URL in the root .env and network access."),
];
if (!process.argv.includes("--db-only")) {
  checks.push(check("Redis", checkRedis, "Check Docker and REDIS_PASSWORD."));
}
await Promise.all(checks);
