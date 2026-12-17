import { Worker } from "bullmq";
import { redisConnection } from "./redis.js";

const connection = redisConnection();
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
  await worker.close();
  await connection.quit();
  console.log(JSON.stringify({ service: "worker", event: "stopped", time: new Date().toISOString() }));
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
