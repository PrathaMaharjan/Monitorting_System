import { readFile, statfs } from "node:fs/promises";
import { cpus, freemem, platform, totalmem, uptime } from "node:os";
import { parse as pathParts } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const reportInterval = 60_000;
const token = process.env.INFRA_INGEST_TOKEN?.trim();
const diskPath = process.env.INFRA_DISK_PATH?.trim() || pathParts(process.cwd()).root;

function endpoint(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname);
    return (url.protocol === "https:" || local) && !url.username && !url.password && !url.hash ? url : null;
  } catch {
    return null;
  }
}

function cpuTicks() {
  return cpus().reduce((all, { times }) => ({
    idle: all.idle + times.idle,
    total: all.total + times.user + times.nice + times.sys + times.idle + times.irq,
  }), { idle: 0, total: 0 });
}

async function memoryAvailable() {
  if (platform() !== "linux") return freemem();
  const info = await readFile("/proc/meminfo", "utf8").catch(() => "");
  const available = /^MemAvailable:\s+(\d+)\s+kB/m.exec(info)?.[1];
  return available === undefined ? freemem() : Number(available) * 1024;
}

async function sample() {
  const start = cpuTicks();
  const [disk, available] = await Promise.all([statfs(diskPath), memoryAvailable(), delay(1000)]);
  const end = cpuTicks();
  const totalTicks = end.total - start.total;
  if (totalTicks <= 0) throw new Error("CPU usage could not be measured.");
  const busy = Math.max(0, Math.min(100, 100 * (1 - (end.idle - start.idle) / totalTicks)));
  const memoryTotalBytes = totalmem();
  return {
    cpuPercent: Math.round(busy * 10) / 10,
    memoryUsedBytes: Math.max(0, memoryTotalBytes - available),
    memoryTotalBytes,
    diskUsedBytes: (disk.blocks - disk.bfree) * disk.bsize,
    diskTotalBytes: disk.blocks * disk.bsize,
    uptimeSeconds: Math.floor(uptime()),
  };
}

async function report(url: URL, credential: string) {
  const payload = await sample();
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  await response.body?.cancel().catch(() => {});
  if (response.status !== 204) throw new Error(`Sitewatch returned HTTP ${response.status}.`);
  console.log(`Infrastructure sample recorded at ${new Date().toISOString()}`);
}

const url = endpoint(process.env.INFRA_INGEST_URL);
if (!url || !token || !/^[a-f0-9]{64}$/i.test(token)) {
  console.error("Set INFRA_INGEST_URL to the Sitewatch HTTPS endpoint and INFRA_INGEST_TOKEN to its agent credential.");
  process.exitCode = 1;
} else {
  const watch = process.argv.includes("--watch");
  do {
    try {
      await report(url, token);
    } catch (error) {
      console.error("Could not record the infrastructure sample.", error instanceof Error ? error.message : "");
      if (!watch) process.exitCode = 1;
    }
    if (watch) await delay(reportInterval);
  } while (watch);
}
