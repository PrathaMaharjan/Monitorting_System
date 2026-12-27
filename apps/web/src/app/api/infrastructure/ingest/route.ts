import { timingSafeEqual } from "node:crypto";
import { infrastructureWebsiteId, parseInfrastructureSample, recordInfrastructureSample } from "@/lib/infrastructure-db";

const maxBytes = 2048;
const tokenPattern = /^[a-f0-9]{64}$/i;

async function readSample(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return parseInfrastructureSample(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  const websiteId = infrastructureWebsiteId();
  const expected = process.env.INFRA_INGEST_TOKEN?.trim() ?? "";
  if (!websiteId || !tokenPattern.test(expected)) {
    return Response.json({ error: "Infrastructure reporting is unconfigured." }, { status: 503 });
  }
  const provided = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!provided || !timingSafeEqual(Buffer.from(provided, "hex"), Buffer.from(expected, "hex"))) {
    return Response.json({ error: "Invalid agent credential." }, { status: 401 });
  }
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Use application/json." }, { status: 415 });
  }
  const sample = await readSample(request);
  if (!sample) return Response.json({ error: "Invalid metric sample." }, { status: 400 });

  const result = await recordInfrastructureSample(websiteId, sample);
  if (!result.configured) return Response.json({ error: "Configured website is unavailable." }, { status: 503 });
  if (!result.accepted) return Response.json({ error: "No new sample recorded. Check the server binding or reporting interval." },
    { status: 429, headers: { "Retry-After": "30" } });
  return new Response(null, { status: 204 });
}
