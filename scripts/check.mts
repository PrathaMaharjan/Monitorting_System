import pg from "pg";
import { Redis } from "ioredis";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} in .env`);
  return value;
}

const host = "127.0.0.1";
const db = new pg.Client({
  host,
  port: Number(process.env.POSTGRES_PORT ?? 15432),
  user: required("POSTGRES_USER"),
  database: required("POSTGRES_DB"),
  password: required("POSTGRES_PASSWORD"),
  connectionTimeoutMillis: 5000,
  query_timeout: 5000,
});
const redis = new Redis({
  host,
  port: Number(process.env.REDIS_PORT ?? 16379),
  password: required("REDIS_PASSWORD"),
  lazyConnect: true,
  retryStrategy: () => null,
  connectTimeout: 5000,
  commandTimeout: 5000,
});
redis.on("error", () => {}); // Report failures through the awaited commands below.

async function check(name: string, test: () => Promise<void>) {
  try {
    await test();
    console.log(`${name} OK`);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    console.error(`${name} failed (${code ?? "check service status and .env"})`);
    process.exitCode = 1;
  }
}

try {
  await Promise.all([
    check("PostgreSQL", async () => {
      await db.connect();
      const { rows } = await db.query("SELECT 1 AS ok");
      if (rows[0]?.ok !== 1) throw new Error();
    }),
    check("Redis", async () => {
      await redis.connect();
      if (await redis.ping() !== "PONG") throw new Error();
    }),
  ]);
} finally {
  redis.disconnect();
  await db.end();
}
