import { lookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

export type CheckResult = {
  status: "success" | "failure" | "timeout";
  httpStatus: number | null;
  responseTimeMs: number | null;
  error: string | null;
};

const redirects = new Set([301, 302, 303, 307, 308]);

function isPublic(address: string) {
  const ip = ipaddr.process(address);
  if (ip.range() !== "unicast") return false;
  // Restrict IPv6 to global unicast. The library also excludes special ranges inside it.
  return ip.kind() === "ipv4" || (ip.toByteArray()[0] & 0xe0) === 0x20;
}

function fail(message: string) {
  return Object.assign(new Error(message), { code: "UNSAFE_TARGET" });
}

function requestHeaders(url: URL, signal: AbortSignal) {
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      (url.port && url.port !== (url.protocol === "https:" ? "443" : "80"))) {
    throw fail("Only public HTTP and HTTPS URLs on standard ports can be monitored.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublic(host)) throw fail("The address is outside the public internet.");

  const protocol = url.protocol === "https:" ? https : http;
  return new Promise<{ status: number; location?: string }>((resolve, reject) => {
    const options: http.RequestOptions & { autoSelectFamily: boolean } = {
      signal,
      agent: false,
      autoSelectFamily: false,
      method: "GET",
      headers: { "User-Agent": "Sitewatch-Uptime/1.0", Accept: "*/*" },
      lookup(hostname, _options, callback) {
        lookup(hostname, { all: true }, (error, records) => {
          if (error) return callback(error, "", 0);
          if (!records.length || records.some((record) => !isPublic(record.address))) {
            return callback(fail("DNS returned a non-public address."), "", 0);
          }
          // The same validated address is used for the connection.
          const selected = records.find((record) => record.family === 4) ?? records[0];
          callback(null, selected.address, selected.family);
        });
      },
    };
    const request = protocol.request(url, options, (response) => {
      const status = response.statusCode ?? 0;
      resolve({ status, location: response.headers.location });
      response.destroy();
    });
    request.on("error", reject);
    request.end();
  });
}

export async function checkHttp(target: string, timeoutMs: number, expected: number[]): Promise<CheckResult> {
  const start = performance.now();
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    let url = new URL(target);
    for (let hop = 0; hop <= 5; hop++) {
      const { status, location } = await requestHeaders(url, signal);
      if (redirects.has(status) && location) {
        if (hop === 5) return { status: "failure", httpStatus: status, responseTimeMs: Math.round(performance.now() - start), error: "Too many redirects." };
        url = new URL(location, url);
        continue;
      }

      const ok = expected.length ? expected.includes(status) : status >= 200 && status < 300;
      return { status: ok ? "success" : "failure", httpStatus: status || null,
        responseTimeMs: Math.round(performance.now() - start), error: ok ? null : `Unexpected HTTP status ${status}.` };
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
