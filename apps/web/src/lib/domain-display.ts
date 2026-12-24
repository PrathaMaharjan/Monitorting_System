const labels: Record<string, string> = {
  registered: "Date available",
  unreported: "Date unavailable",
  unsupported: "Lookup unavailable",
  not_found: "No public record",
  error: "Lookup failed",
};

export function domainCheckLabel(state: string | null, status: string | null) {
  if (status === "timeout") return "Timed out";
  return state && Object.hasOwn(labels, state) ? labels[state] : status ?? "Awaiting check";
}
