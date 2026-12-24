import https from "node:https";
import { parse } from "tldts";
import { assertPublicHost, publicLookup, type CheckResult } from "./http-check.js";

const bootstrapUrl = new URL("https://data.iana.org/rdap/dns.json");
const day = 86_400_000;
const maxResponseBytes = 512 * 1024;
const redirects = new Set([301, 302, 303, 307, 308]);

type State = "registered" | "unreported" | "unsupported" | "not_found" | "error";
type Registration = {
  domain: string | null;
  state: State;
  expiresAt?: string;
  expirySource?: "Registrar" | "Registry" | "Manual";
  registrar?: string;
  registryStatus?: string;
};
type DomainResult = CheckResult & { registration: Registration };
type Reply = { status: number; body?: unknown; location?: string };

let bootstrap: { servers: Map<string, string[]>; expires: number } | undefined;
let refreshing: Promise<Map<string, string[]>> | undefined;

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const clean = (value: unknown) => typeof value === "string"
  ? value.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 240) || undefined : undefined;

function requestJson(url: URL, signal: AbortSignal) {
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("RDAP requires HTTPS on port 443.");
  }
  assertPublicHost(url.hostname.replace(/^\[|\]$/g, ""));

  return new Promise<Reply>((resolve, reject) => {
    const options: https.RequestOptions & { autoSelectFamily: boolean } = {
      signal, agent: false, autoSelectFamily: false, lookup: publicLookup, rejectUnauthorized: true,
      headers: { Accept: "application/rdap+json, application/json", "Accept-Encoding": "identity", "User-Agent": "Sitewatch" },
    };
    const request = https.get(url, options, (response) => {
      const status = response.statusCode ?? 0;
      if (status !== 200) {
        resolve({ status, location: response.headers.location });
        response.destroy();
        return;
      }
      void (async () => {
        let size = 0;
        const chunks: Buffer[] = [];
        for await (const chunk of response) {
          const bytes = Buffer.from(chunk);
          size += bytes.length;
          if (size > maxResponseBytes) throw new Error("RDAP response exceeded the size limit.");
          chunks.push(bytes);
        }
        resolve({ status, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown });
      })().catch(reject).finally(() => response.destroy());
    });
    request.on("error", reject);
  });
}

async function readRdap(url: URL, signal: AbortSignal) {
  for (let hop = 0; hop <= 2; hop++) {
    const reply = await requestJson(url, signal);
    if (!redirects.has(reply.status) || !reply.location) return reply;
    url = new URL(reply.location, url);
  }
  throw new Error("Too many RDAP redirects.");
}

async function loadBootstrap(signal: AbortSignal) {
  if (bootstrap && bootstrap.expires > Date.now()) return bootstrap.servers;
  if (!refreshing) {
    refreshing = (async () => {
      const reply = await readRdap(bootstrapUrl, signal);
      if (reply.status !== 200) throw new Error("IANA bootstrap was unavailable.");
      const servers = new Map<string, string[]>();
      for (const entry of list(record(reply.body)?.services)) {
        if (!Array.isArray(entry)) continue;
        const urls = list(entry[1]).filter((value): value is string => typeof value === "string" && value.startsWith("https://"));
        if (!urls.length) continue;
        for (const suffix of list(entry[0])) {
          if (typeof suffix === "string") servers.set(suffix.toLowerCase(), urls);
        }
      }
      if (!servers.size) throw new Error("IANA bootstrap returned no HTTPS services.");
      bootstrap = { servers, expires: Date.now() + day };
      return servers;
    })().finally(() => { refreshing = undefined; });
  }
  return refreshing.catch((error: unknown) => {
    if (bootstrap) return bootstrap.servers;
    throw error;
  });
}

function expiration(events: unknown[], action: string) {
  for (const item of events) {
    const event = record(item);
    const date = event?.eventDate;
    if (event?.eventAction !== action || typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(date)) continue;
    const timestamp = Date.parse(date);
    if (Number.isFinite(timestamp)) return new Date(timestamp).toISOString();
  }
}

function registrarName(entities: unknown[]) {
  for (const value of entities) {
    const entity = record(value);
    if (!entity || !list(entity.roles).includes("registrar")) continue;
    const properties = list(list(entity.vcardArray)[1]);
    for (const field of ["fn", "org"]) {
      const entry = properties.find(value => Array.isArray(value) && value[0] === field);
      const name = clean(list(entry)[3]);
      if (name) return name;
    }
  }
}

function result(registration: Registration, error: string | null = null, status: CheckResult["status"] = "success"): DomainResult {
  return { registration, status, error, httpStatus: null, responseTimeMs: null };
}

export async function checkDomain(target: string, timeoutMs: number): Promise<DomainResult> {
  const signal = AbortSignal.timeout(timeoutMs);
  let domain: string | null = null;
  try {
    const hostname = new URL(target).hostname;
    const name = parse(hostname, { allowPrivateDomains: true });
    if (name.isPrivate) return result({ domain: null, state: "unsupported" }, "This hosted subdomain has no separate public registration.");
    if (!name.isIcann || !name.domain || !name.publicSuffix) {
      return result({ domain: null, state: "unsupported" }, "This website does not use a recognized public domain.");
    }
    domain = name.domain.toLowerCase();
    const services = await loadBootstrap(signal);
    const labels = domain.split(".");
    const urls = labels.map((_, index) => services.get(labels.slice(index).join("."))).find(Boolean);
    if (!urls) return result({ domain, state: "unsupported" }, "No public HTTPS RDAP service is listed for this domain.");

    let lastError = "Could not read the registry response.";
    for (const base of urls.slice(0, 2)) {
      try {
        const endpoint = new URL(base);
        endpoint.pathname = `${endpoint.pathname.replace(/\/+$/, "")}/domain/${encodeURIComponent(domain)}`;
        const reply = await readRdap(endpoint, signal);
        if (reply.status === 404) return result({ domain, state: "not_found" }, "The registry returned no public registration record.");
        if (reply.status !== 200) {
          lastError = reply.status === 429 ? "The registry rate-limited the lookup." : `The registry returned HTTP ${reply.status}.`;
          continue;
        }
        const data = record(reply.body);
        if (!data || data.objectClassName !== "domain" ||
          (typeof data.ldhName === "string" && data.ldhName.toLowerCase() !== domain)) continue;
        const events = list(data.events);
        const registrarExpiry = expiration(events, "registrar expiration");
        const expiresAt = registrarExpiry ?? expiration(events, "expiration");
        const registration: Registration = {
          domain, state: expiresAt ? "registered" : "unreported", expiresAt,
          expirySource: expiresAt ? (registrarExpiry ? "Registrar" : "Registry") : undefined,
          registrar: registrarName(list(data.entities)),
          registryStatus: list(data.status).slice(0, 8).map(clean).filter(Boolean).join(", ") || undefined,
        };
        return result(registration, expiresAt ? null : "The registry did not publish an expiration date.");
      } catch {
        if (signal.aborted) break;
      }
    }
    if (!signal.aborted) return result({ domain, state: "error" }, lastError, "failure");
  } catch {
    if (!signal.aborted) return result({ domain, state: "error" }, "Could not load public RDAP data.", "failure");
  }
  return result({ domain, state: "error" }, "The RDAP lookup timed out.", "timeout");
}
