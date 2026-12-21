import { Queue } from "bullmq";
import { redisConnection } from "./redis.js";
import { registerUptime, uptimeQueueName } from "./uptime.js";

const connection = redisConnection();
const queue = new Queue("system-heartbeat", { connection });
const uptimeQueue = new Queue(uptimeQueueName, { connection });

try {
  await queue.upsertJobScheduler(
    "system-heartbeat-every-minute",
    { every: 60_000 },
    { name: "heartbeat", data: {}, opts: { removeOnComplete: 10, removeOnFail: 20 } },
  );
  await registerUptime(uptimeQueue);
  console.log(JSON.stringify({ service: "scheduler", event: "registered", time: new Date().toISOString() }));
} finally {
  await queue.close();
  await uptimeQueue.close();
  await connection.quit();
}
