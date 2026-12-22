import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Activity, CheckCircle2, Clock3, Download } from "lucide-react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { mean, percentage, reportIncidents, reportMetrics, reportTrend, reportWebsites, type IncidentRow, type Metrics, type Trend } from "@/lib/report-db";
import { reportLink, reportOptions, type ReportOptions } from "@/lib/report-options";
import ReportFilters from "./report-filters";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const labels = { uptime: "Uptime", performance: "Performance", incidents: "Incidents" };
const formatUtc = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const pct = (value: number | null) => value === null ? "No data" : `${value.toFixed(2)}%`;
const ms = (value: number | null) => value === null ? "No data" : `${value} ms`;

function Chart({ options, trend }: { options: ReportOptions; trend: Trend[] }) {
  const uptime = options.kind === "uptime";
  const rangeStart = Date.parse(options.start);
  const end = Date.parse(options.end);
  const hour = end - rangeStart <= 86_400_000;
  const stride = hour ? 3600000 : 86_400_000;
  const start = Math.floor(rangeStart / stride) * stride;
  const byTime = new Map(trend.map((row) => [row.bucket.getTime(), row]));
  const max = uptime ? 100 : Math.max(1, ...trend.map((row) => row.response ?? 0));
  const slots = Array.from({ length: Math.ceil((end - start) / stride) }, (_, index) => {
    const time = start + index * stride;
    const row = byTime.get(time);
    return { time, value: !row ? null : uptime ? percentage(row.ok, row.checks) : row.response };
  });
  const title = uptime ? "Availability trend" : "Response time trend";
  return <section className="panel">
    <div className="panel-heading"><div><h2>{title}</h2><p>{hour ? "Hourly" : "Daily"} · UTC · Blank buckets have no data</p></div>
      {uptime ? <CheckCircle2 size={19} /> : <Activity size={19} />}</div>
    {slots.every(({ value }) => value === null)
      ? <div className="empty"><strong>No measurements in this period</strong></div>
      : <>
        <div className="chart" aria-label={title} style={slots.length > 120 ? { gap: 0 } : undefined}>
          {slots.map(({ time, value }) => {
            const label = `${formatUtc.format(time)} UTC · ${uptime ? pct(value) : ms(value)}`;
            return <div className="chart-column" key={time} title={label}>
              {value !== null && <div style={{ height: `${Math.max(1, value / max * 100)}%` }} />}
              <span className="sr-only">{label}</span>
            </div>;
          })}
        </div>
        <div className="mx-4 mb-4 flex justify-between text-xs text-slate-600">
          <span>{formatUtc.format(rangeStart)}</span><span>{formatUtc.format(end)} UTC</span>
        </div>
      </>}
  </section>;
}

function MetricsReport({ options, rows, trend }: { options: ReportOptions; rows: Metrics[]; trend: Trend[] }) {
  const totals = rows.reduce((acc, row) => ({
    ok: acc.ok + row.ok, checks: acc.checks + row.checks,
    misses: acc.misses + row.failed + row.timed_out,
    responses: acc.responses + row.responses, responseSum: acc.responseSum + row.response_sum,
  }), { ok: 0, checks: 0, misses: 0, responses: 0, responseSum: 0 });
  const uptime = options.kind === "uptime";
  return <>
    <section className="metrics" aria-label="Report summary">
      <article className="panel metric"><div className="metric-top">Recorded checks</div><strong>{totals.checks}</strong></article>
      {uptime ? <>
        <article className="panel metric"><div className="metric-top">Availability</div><strong>{pct(percentage(totals.ok, totals.checks))}</strong></article>
        <article className="panel metric"><div className="metric-top">Failed or timed out</div><strong>{totals.misses}</strong></article>
      </> : <>
        <article className="panel metric"><div className="metric-top">Average response</div><strong>{ms(mean(totals.responseSum, totals.responses))}</strong></article>
        <article className="panel metric"><div className="metric-top">Timed responses</div><strong>{totals.responses}</strong></article>
      </>}
    </section>
    <Chart options={options} trend={trend} />
    <section className="panel table-scroll" aria-label={uptime ? "Uptime results" : "Performance results"}>
      {rows.length === 0 ? <div className="empty"><strong>No matching {options.group === "monitor" ? "monitors" : "websites"}</strong></div> : <table>
        <thead><tr><th>Website</th>{options.group === "monitor" && <th>Monitor</th>}<th>Checks</th>
          {uptime ? <><th>Passed</th><th>Failed</th><th>Timed out</th><th>Availability</th></> :
            <><th>Timed responses</th><th>Avg.</th><th>Min.</th><th>Max.</th></>}
        </tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}>
          <td><strong>{row.website}</strong></td>{options.group === "monitor" && <td>{row.monitor} · {row.kind}</td>}<td>{row.checks}</td>
          {uptime ? <><td>{row.ok}</td><td>{row.failed}</td><td>{row.timed_out}</td><td>{pct(percentage(row.ok, row.checks))}</td></>
            : <><td>{row.responses}</td><td>{ms(mean(row.response_sum, row.responses))}</td><td>{ms(row.low)}</td><td>{ms(row.high)}</td></>}
        </tr>)}</tbody>
      </table>}
    </section>
    <p className="text-sm text-slate-600">
      {options.group === "website" ? "Website figures use the primary HTTP uptime monitor only. " : "Individual monitor figures include website and API checks. "}
      {uptime ? "Availability is passed checks divided by recorded checks. Failed and timed-out checks count against it." : "Response time measures the time to response headers. Only checks with a recorded response time are averaged."}
      {" "}Missing results and checks recorded during a maintenance window are excluded.
    </p>
  </>;
}

function IncidentsReport({ rows }: { rows: IncidentRow[] }) {
  const duration = (seconds: number) => `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m ${seconds % 60}s`;
  return <section className="panel table-scroll" aria-label="Incident report">
    <div className="panel-heading"><div><h2>Incidents during the selected period</h2><p>Duration counts only the part inside the selected period.</p></div><Clock3 size={19} /></div>
    {!rows.length ? <div className="empty"><strong>No incidents in this period</strong></div> : <table>
      <thead><tr><th>Incident</th><th>Website</th><th>Severity</th><th>Status</th><th>Started (UTC)</th><th>Resolved (UTC)</th><th>Duration in period</th></tr></thead>
      <tbody>{rows.slice(0, 100).map((row, index) => <tr key={index}>
        <td><strong>{row.title}</strong><p className="text-xs text-slate-600">{row.monitor}</p></td>
        <td>{row.website}</td><td>{row.severity}</td><td>{row.status}</td><td>{formatUtc.format(row.started_at)}</td>
        <td>{row.resolved_at ? formatUtc.format(row.resolved_at) : "—"}</td><td>{duration(row.duration_seconds)}</td>
      </tr>)}</tbody>
    </table>}
    {rows.length > 100 && <p className="px-4 py-3 text-sm">Showing the latest 100 incidents. The CSV includes the full period.</p>}
  </section>;
}

async function Content({ searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") params.set(key, value);
  }
  const [organization, websites] = await Promise.all([
    db.query<{ name: string; report_time: Date }>("SELECT name, statement_timestamp() AS report_time FROM organizations WHERE id = $1", [user.organization_id]),
    reportWebsites(user.organization_id),
  ]);
  const { name: organizationName, report_time } = organization.rows[0];
  const parsed = reportOptions(params, report_time.getTime());
  const options = parsed ?? reportOptions(new URLSearchParams(), report_time.getTime())!;
  const [rows, trend, incidents] = await Promise.all([
    parsed && options.kind !== "incidents" ? reportMetrics(user.organization_id, options) : [],
    parsed && options.kind !== "incidents" ? reportTrend(user.organization_id, options) : [],
    parsed && options.kind === "incidents" ? reportIncidents(user.organization_id, options, true) : [],
  ]);
  const csv = reportLink(options, { start: options.start, end: options.end });
  return <Workspace user={user} organization={organizationName} section="Reports">
    <div className="page-heading"><div><h1>Reports</h1><p>Review recorded monitoring results and download them as CSV.</p></div>
      {parsed && <a className="primary-button" href={`/api/reports/export?${csv}`}><Download size={16} /> Export CSV</a>}
    </div>
    <nav className="flex flex-wrap gap-2" aria-label="Report kind">{Object.entries(labels).map(([kind, label]) =>
      <Link href={`/reports?${reportLink(options, { kind })}`} key={kind} aria-current={options.kind === kind ? "page" : undefined}
        className={options.kind === kind ? "primary-button" : "time-chip"}>{label}</Link>)}</nav>
    <ReportFilters options={options} websites={websites} key={reportLink(options).toString()} />
    {!parsed ? <p className="form-error" role="alert">Enter a valid date range of at most 366 days.</p> : <>
      <p className="text-sm text-slate-600">{formatUtc.format(new Date(options.start))} to {formatUtc.format(new Date(options.end))} UTC</p>
      {options.kind === "incidents" ? <IncidentsReport rows={incidents} /> : <MetricsReport options={options} rows={rows} trend={trend} />}
    </>}
  </Workspace>;
}

export default function ReportsPage(props: Props) {
  return <Suspense fallback={<main className="loading">Loading reports…</main>}><Content {...props} /></Suspense>;
}
