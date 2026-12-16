function log(event: string) {
  console.log(JSON.stringify({ service: "worker", event, time: new Date().toISOString() }));
}

// Only process liveness. Scheduled checks will be connected in a later phase.
log("started");
const heartbeat = setInterval(() => log("heartbeat"), 60_000);

function shutdown() {
  clearInterval(heartbeat);
  log("stopped");
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
