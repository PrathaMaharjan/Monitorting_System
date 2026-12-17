import { Redis } from "ioredis";

export function redisConnection() {
  const password = process.env.REDIS_PASSWORD;
  if (!password) throw new Error("REDIS_PASSWORD is required");

  return new Redis({
    host: "127.0.0.1",
    port: Number(process.env.REDIS_PORT ?? 16379),
    password,
    maxRetriesPerRequest: null,
    retryStrategy: (attempt) => Math.min(attempt * 1000, 5000),
  });
}
