export const nepalTimeZone = "Asia/Kathmandu";
const offsetMilliseconds = (5 * 60 + 45) * 60_000;
const formatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: nepalTimeZone,
});

export function formatNepalTime(value: Date | number | string) {
  return formatter.format(typeof value === "string" ? new Date(value) : value);
}

export function nepalDate(value: string) {
  return new Date(Date.parse(value) + offsetMilliseconds).toISOString().slice(0, 10);
}

export function parseNepalDateTime(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN;
  const local = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(local) || new Date(local).toISOString().slice(0, 16) !== value) return NaN;
  return local - offsetMilliseconds;
}

export function nepalBucketStart(timestamp: number, stride: number) {
  return Math.floor((timestamp + offsetMilliseconds) / stride) * stride - offsetMilliseconds;
}
