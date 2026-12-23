import { requireRole } from "@/lib/authorize";
import { readers } from "@/lib/catalog";
import { nepalDate } from "@/lib/nepal-time";
import { reportOptions } from "@/lib/report-options";
import { mean, percentage, reportIncidents, reportMetrics } from "@/lib/report-db";
import { csv } from "@/lib/report-csv";

export async function GET(request: Request) {
  const { user, error } = await requireRole(readers);
  if (error) return error;
  const options = reportOptions(new URL(request.url).searchParams, Date.now(), true);
  if (!options) return Response.json({ error: "Choose a valid date range of at most 366 days." }, { status: 400 });
  let contents: string;
  if (options.kind === "incidents") {
    const rows = await reportIncidents(user.organization_id, options);
    contents = csv(["Website", "Monitor", "Title", "Severity", "Status", "Started (UTC)", "Resolved (UTC)", "Duration in range (seconds)", "Range start (UTC)", "Range end (UTC)"], rows.map((row) => [
      row.website, row.monitor, row.title, row.severity, row.status, row.started_at.toISOString(),
      row.resolved_at?.toISOString() ?? null, row.duration_seconds, options.start, options.end,
    ]));
  } else {
    const rows = await reportMetrics(user.organization_id, options);
    const common = ["Website", "Monitor", "Monitor type"];
    const range = ["Range start (UTC)", "Range end (UTC)"];
    contents = options.kind === "uptime"
      ? csv([...common, "Recorded checks", "Passed", "Failed", "Timed out", "Availability (%)", "Failed or timed out (%)", ...range], rows.map((row) => [
        row.website, row.monitor, row.kind, row.checks, row.ok, row.failed, row.timed_out,
        percentage(row.ok, row.checks)?.toFixed(2) ?? null, percentage(row.failed + row.timed_out, row.checks)?.toFixed(2) ?? null,
        options.start, options.end,
      ]))
      : csv([...common, "Recorded checks", "Timed responses", "Average (ms)", "Minimum (ms)", "Maximum (ms)", ...range], rows.map((row) => [
        row.website, row.monitor, row.kind, row.checks, row.responses, mean(row.response_sum, row.responses), row.low, row.high, options.start, options.end,
      ]));
  }
  return new Response(contents, { headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="sitewatch-${options.kind}-${nepalDate(options.start)}.csv"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}
