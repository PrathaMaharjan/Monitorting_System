import { Queue, Worker } from "bullmq";
import { redisConnection } from "./redis.js";
import { createDatabasePool } from "./db.js";
import { registerUptime, runUptimeJob, uptimeQueueName } from "./uptime.js";
import { createEmailAlerts } from "./email-alerts.js";
import { createSentrySync } from "./sentry-issues.js";
import { createCloudWatchSync } from "./cloudwatch-metrics.js";

const db = createDatabasePool();
const connection = redisConnection();
const emailAlerts = createEmailAlerts(db, connection);
const sentrySync = createSentrySync(db, connection);
const cloudWatchSync = createCloudWatchSync(db, connection);
const uptimeQueue = new Queue(uptimeQueueName, { connection });
const uptimeWorker = new Worker(uptimeQueueName, (job) => runUptimeJob(db, uptimeQueue, job), { connection, concurrency: 8 });
uptimeQueue.on("error", (error) => console.error("Uptime queue error:", error.message));
uptimeWorker.on("error", (error) => console.error("Uptime worker error:", error.message));
uptimeWorker.on("failed", (job, error) => console.error(`Uptime job ${job?.id} failed: ${error.message}`));
const worker = new Worker(
  "system-heartbeat",
  async (job) => {
    if (job.name !== "heartbeat") throw new Error(`Unexpected job: ${job.name}`);
    console.log(JSON.stringify({ service: "worker", event: "job-completed", jobId: job.id, time: new Date().toISOString() }));
  },
  { connection, concurrency: 1 },
);

worker.on("error", (error) => console.error("Worker error:", error.message));
worker.on("failed", (job, error) => console.error(`Job ${job?.id} failed: ${error.message}`));
worker.on("ready", () => console.log(JSON.stringify({ service: "worker", event: "ready", time: new Date().toISOString() })));

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await Promise.all([worker.close(), uptimeWorker.close(), emailAlerts?.close(), sentrySync?.close(), cloudWatchSync?.close()]);
  await uptimeQueue.close();
  await db.end();
  await connection.quit();
  console.log(JSON.stringify({ service: "worker", event: "stopped", time: new Date().toISOString() }));
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());

try {
  await registerUptime(uptimeQueue);
  console.log(JSON.stringify({ service: "worker", event: "uptime-scheduler-ready", time: new Date().toISOString() }));
  if (emailAlerts) {
    await emailAlerts.register();
    console.log(JSON.stringify({ service: "worker", event: "email-alerts-ready", time: new Date().toISOString() }));
  } else {
    console.log(JSON.stringify({ service: "worker", event: "email-alerts-unconfigured" }));
  }
  if (sentrySync) {
    await sentrySync.register().catch(() => console.error("Could not register the Sentry sync schedule."));
  } else {
    console.log(JSON.stringify({ service: "worker", event: "sentry-sync-unconfigured" }));
  }
  if (cloudWatchSync) {
    await cloudWatchSync.register().catch(() => console.error("Could not register the CloudWatch sync schedule."));
  }
} catch (error) {
  if (!stopping) {
    console.error("Could not register the uptime schedule:", error);
    process.exitCode = 1;
    await shutdown();
  }
}
