import { lookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";

export type CheckResult = {
  status: "success" | "failure" | "timeout";
  httpStatus: number | null;
  responseTimeMs: number | null;
  error: string | null;
};

const redirects = new Set([301, 302, 303, 307, 308]);
const maxJsonBytes = 64 * 1024;
type ApiExpectations = { contentType?: string; requiredFields?: string[] };
type ProbeResponse = { status: number; location?: string; responseTimeMs: number; validationError?: string };

function hasField(document: unknown, path: string) {
  let value = document;
  for (const key of path.split(".")) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return false;
    value = (value as Record<string, unknown>)[key];
  }
  return true;
}

async function validateBody(response: http.IncomingMessage, requiredFields: string[]) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of response) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > maxJsonBytes) return "JSON response exceeds the 64 KiB limit.";
    chunks.push(bytes);
  }
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { return "Response body is not valid JSON."; }
  if (!requiredFields.every((field) => hasField(value, field))) return "Response is missing a required JSON field.";
}

function isPublic(address: string) {
  const ip = ipaddr.process(address);
  if (ip.range() !== "unicast") return false;
  // Restrict IPv6 to global unicast. The library also excludes special ranges inside it.
  return ip.kind() === "ipv4" || (ip.toByteArray()[0] & 0xe0) === 0x20;
}

export function assertPublicHost(host: string) {
  if (isIP(host) && !isPublic(host)) throw fail("The address is outside the public internet.");
}

export const publicLookup: LookupFunction = (hostname, _options, callback) => {
  lookup(hostname, { all: true }, (error, records) => {
    if (error) return callback(error, "", 0);
    if (!records.length || records.some((record) => !isPublic(record.address))) {
      return callback(fail("DNS returned a non-public address."), "", 0);
    }
    const selected = records.find((record) => record.family === 4) ?? records[0];
    callback(null, selected.address, selected.family);
  });
};

function fail(message: string) {
  return Object.assign(new Error(message), { code: "UNSAFE_TARGET" });
}

function requestProbe(url: URL, signal: AbortSignal, startedAt: number, expected: number[], api?: ApiExpectations) {
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      (url.port && url.port !== (url.protocol === "https:" ? "443" : "80"))) {
    throw fail("Only public HTTP and HTTPS URLs on standard ports can be monitored.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  assertPublicHost(host);

  const protocol = url.protocol === "https:" ? https : http;
  return new Promise<ProbeResponse>((resolve, reject) => {
    const options: http.RequestOptions & { autoSelectFamily: boolean } = {
      signal,
      agent: false,
      autoSelectFamily: false,
      method: "GET",
      headers: { "User-Agent": "Sitewatch-Uptime/1.0", Accept: api?.contentType ?? "*/*", "Accept-Encoding": "identity" },
      lookup: publicLookup,
    };
    const request = protocol.request(url, options, (response) => {
      const status = response.statusCode ?? 0;
      const result: ProbeResponse = {
        status, location: response.headers.location, responseTimeMs: Math.round(performance.now() - startedAt),
      };
      const accepted = expected.length ? expected.includes(status) : status >= 200 && status < 300;
      if (!api || !accepted || (redirects.has(status) && result.location)) {
        resolve(result);
        response.destroy();
        return;
      }
      const contentType = response.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
      if (api.contentType && contentType !== api.contentType) {
        resolve({ ...result, validationError: "Unexpected response content type." });
        response.destroy();
        return;
      }
      if (!api.requiredFields?.length) {
        resolve(result);
        response.destroy();
        return;
      }
      validateBody(response, api.requiredFields)
        .then((validationError) => resolve({ ...result, validationError }), reject)
        .finally(() => response.destroy());
    });
    request.on("error", reject);
    request.end();
  });
}

export async function checkHttp(target: string, timeoutMs: number, expected: number[], api?: ApiExpectations): Promise<CheckResult> {
  const start = performance.now();
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    let url = new URL(target);
    for (let hop = 0; hop <= 5; hop++) {
      const { status, location, responseTimeMs, validationError } = await requestProbe(url, signal, start, expected, api);
      if (redirects.has(status) && location) {
        if (hop === 5) return { status: "failure", httpStatus: status, responseTimeMs, error: "Too many redirects." };
        const destination = new URL(location, url);
        if (api && destination.origin !== url.origin) {
          return { status: "failure", httpStatus: status, responseTimeMs, error: "API redirected to a different origin." };
        }
        url = destination;
        continue;
      }

      const accepted = expected.length ? expected.includes(status) : status >= 200 && status < 300;
      const error = accepted ? validationError ?? null : `Unexpected HTTP status ${status}.`;
      return { status: error ? "failure" : "success", httpStatus: status || null, responseTimeMs, error };
    }
    throw new Error("Redirect limit exceeded");
  } catch (failure) {
    if (signal.aborted) return { status: "timeout", httpStatus: null, responseTimeMs: null, error: "Request timed out." };
    const code = failure && typeof failure === "object" && "code" in failure ? failure.code : undefined;
    const error = code === "UNSAFE_TARGET" ? "Target must resolve to a public HTTP or HTTPS address on a standard port."
      : code === "ENOTFOUND" || code === "EAI_AGAIN" ? "DNS lookup failed." : "Could not connect to the website.";
    return { status: "failure", httpStatus: null, responseTimeMs: null, error };
  }
}
