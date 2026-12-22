import { validId } from "./catalog";

export const reportKinds = ["uptime", "performance", "incidents"] as const;
export const reportWindows = ["24h", "7d", "30d", "custom"] as const;
const hours = { "24h": 24, "7d": 168, "30d": 720 };
const day = 86_400_000;

type Kind = typeof reportKinds[number];
type Window = typeof reportWindows[number];
export type ReportOptions = {
  kind: Kind; window: Window; group: "website" | "monitor"; website: string | null;
  start: string; end: string; from: string; to: string;
};

function utcDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const parsed = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? parsed : NaN;
}

export function reportOptions(input: URLSearchParams, now: number, useExactRange = false): ReportOptions | null {
  const kind = reportKinds.find((item) => item === input.get("kind")) ?? "uptime";
  const window = reportWindows.find((item) => item === input.get("window")) ?? "7d";
  const group = input.get("group") === "monitor" ? "monitor" : "website";
  const website = input.get("website") || null;
  if (website && !validId(website)) return null;
  const from = input.get("from") ?? "";
  const to = input.get("to") ?? "";
  let start: number;
  let end: number;
  if (useExactRange && input.has("start") && input.has("end")) {
    start = Date.parse(input.get("start") ?? "");
    end = Date.parse(input.get("end") ?? "");
  } else if (window === "custom") {
    start = utcDate(from);
    end = utcDate(to) + day;
  } else {
    start = now - hours[window] * 3600000;
    end = now;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 366 * day) return null;
  return { kind, window, group, website, start: new Date(start).toISOString(), end: new Date(end).toISOString(), from, to };
}

export function reportLink(options: ReportOptions, adjustments: Record<string, string> = {}) {
  return new URLSearchParams({
    kind: options.kind, window: options.window, group: options.group, website: options.website ?? "",
    from: options.from, to: options.to, ...adjustments,
  });
}
