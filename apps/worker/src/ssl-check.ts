import { isIP } from "node:net";
import tls from "node:tls";
import { assertPublicHost, publicLookup, type CheckResult } from "./http-check.js";

type SslResult = CheckResult & { certificate: { expiresAt: string; issuer: string | null } | null };

const failureMessages: Record<string, string> = {
  CERT_HAS_EXPIRED: "The HTTPS certificate has expired.",
  CERT_NOT_YET_VALID: "The HTTPS certificate is not yet valid.",
  ERR_TLS_CERT_ALTNAME_INVALID: "The HTTPS certificate does not match the website hostname.",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "The HTTPS certificate chain could not be verified.",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "The HTTPS certificate issuer is not trusted.",
  DEPTH_ZERO_SELF_SIGNED_CERT: "The HTTPS certificate is self-signed.",
  SELF_SIGNED_CERT_IN_CHAIN: "The HTTPS certificate chain contains an untrusted self-signed certificate.",
  UNSAFE_TARGET: "The HTTPS target must resolve to a public address.",
  ENOTFOUND: "DNS lookup failed.",
  EAI_AGAIN: "DNS lookup failed.",
};

function failure(error: string, status: "failure" | "timeout" = "failure"): SslResult {
  return { status, error, httpStatus: null, responseTimeMs: null, certificate: null };
}

export async function checkSsl(target: string, timeoutMs: number): Promise<SslResult> {
  const startedAt = performance.now();
  try {
    const url = new URL(target);
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
      return failure("Only public HTTPS origins on port 443 can be monitored.");
    }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    assertPublicHost(host);
    return await new Promise<SslResult>((resolve) => {
      const options: tls.ConnectionOptions & { autoSelectFamily: boolean } = {
        host, port: 443, servername: isIP(host) ? undefined : host,
        autoSelectFamily: false, lookup: publicLookup, rejectUnauthorized: true,
      };
      const socket = tls.connect(options);
      const timer = setTimeout(() => finish(failure("TLS handshake timed out.", "timeout")), timeoutMs);
      function finish(result: SslResult) {
        clearTimeout(timer);
        socket.destroy();
        resolve(result);
      }
      socket.once("secureConnect", () => {
        const certificate = socket.getPeerCertificate();
        const expiry = Date.parse(certificate.valid_to);
        if (!socket.authorized || !Number.isFinite(expiry)) {
          finish(failure("The HTTPS certificate could not be verified."));
          return;
        }
        const issuer = certificate.issuer?.CN || certificate.issuer?.O;
        const issuerName = Array.isArray(issuer) ? issuer.join(", ") : issuer;
        finish({
          status: "success", error: null, httpStatus: null, responseTimeMs: Math.round(performance.now() - startedAt),
          certificate: { expiresAt: new Date(expiry).toISOString(), issuer: issuerName?.slice(0, 240) ?? null },
        });
      });
      socket.on("error", (error: NodeJS.ErrnoException) => {
        finish(failure(failureMessages[error.code ?? ""] ?? "Could not establish a verified TLS connection."));
      });
      socket.once("close", () => finish(failure("The TLS connection closed before verification.")));
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "";
    return failure(failureMessages[code] ?? "Could not establish a verified TLS connection.");
  }
}
