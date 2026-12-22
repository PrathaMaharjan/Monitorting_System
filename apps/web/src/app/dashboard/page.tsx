import { Activity, ArrowDownRight, Bell, CheckCircle2, Clock3, Globe2, Minus, Radio } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";

type Monitor = { id: string; name: string; website: string; type: string; last_status: string | null; is_enabled: boolean; last_checked_at: Date | null; http_status: number | null; response_time_ms: number | null };
type Incident = { id: string; title: string; severity: string; status: string; started_at: Date };
type Summary = { total: number; enabled: number; checks: number; successful: number; response: number | null; incidents: number };
const time = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

async function DashboardContent() {
  const user = await currentUser();
  if (!user) redirect("/login");

  const scope = `FROM monitors m JOIN websites w ON w.id = m.website_id
    JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
    WHERE c.organization_id = $1 AND w.archived_at IS NULL AND m.archived_at IS NULL`;
  const params = [user.organization_id];
  const enabled = `m.is_enabled AND w.is_active AND
    (m.type <> 'api' OR m.config->>'websiteUrl' = w.base_url)`;
  const [org, summary, monitors, incidents, trend] = await Promise.all([
    db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", params),
    db.query<Summary>(`WITH scoped AS (SELECT m.id, (${enabled}) AS is_enabled ${scope})
      SELECT (SELECT count(*)::int FROM scoped) total,
      (SELECT count(*)::int FROM scoped WHERE is_enabled) enabled,
      count(r.id)::int checks, (count(*) FILTER (WHERE r.status = 'success'))::int successful,
      round(avg(r.response_time_ms))::int response,
      (SELECT count(*)::int FROM incidents i JOIN scoped s ON s.id = i.monitor_id WHERE i.status <> 'resolved') incidents
      FROM check_results r JOIN scoped s ON s.id = r.monitor_id WHERE r.checked_at >= now() - interval '24 hours'`, params),
    db.query<Monitor>(`SELECT m.id, m.name, w.name AS website, m.type, m.last_status,
      (${enabled}) AS is_enabled, m.last_checked_at,
      (SELECT r.http_status FROM check_results r WHERE r.monitor_id = m.id AND r.checked_at = m.last_checked_at LIMIT 1) AS http_status,
      (SELECT r.response_time_ms FROM check_results r WHERE r.monitor_id = m.id AND r.checked_at = m.last_checked_at LIMIT 1) AS response_time_ms
      ${scope} ORDER BY m.last_checked_at DESC NULLS LAST, m.name, m.id LIMIT 8`, params),
    db.query<Incident>(`SELECT i.id, i.title, i.severity, i.status, i.started_at FROM incidents i
      JOIN (SELECT m.id ${scope}) s ON s.id = i.monitor_id
      WHERE i.status <> 'resolved' ORDER BY i.started_at DESC LIMIT 5`, params),
    db.query<{ bucket: Date; response: number }>(`SELECT date_trunc('hour', r.checked_at, 'UTC') AS bucket, round(avg(r.response_time_ms))::int response
      FROM check_results r JOIN (SELECT m.id ${scope}) s ON s.id = r.monitor_id
      WHERE r.checked_at >= now() - interval '24 hours' AND r.response_time_ms IS NOT NULL GROUP BY 1 ORDER BY 1`, params),
  ]);
  const stats = summary.rows[0];
  const maximum = Math.max(1, ...trend.rows.map((row) => row.response));
  const cards = [
    { label: "Monitors", value: stats.total, detail: `${stats.enabled} enabled`, icon: Globe2, color: "violet" },
    { label: "Successful checks", value: stats.checks ? `${(stats.successful / stats.checks * 100).toFixed(1)}%` : "—", detail: `${stats.checks} checks in 24 hours`, icon: CheckCircle2, color: "green" },
    { label: "Avg. response", value: stats.response === null ? "—" : `${stats.response} ms`, detail: "Across checks in 24 hours", icon: Activity, color: "blue" },
    { label: "Open incidents", value: stats.incidents, detail: "Open and acknowledged", icon: Bell, color: "amber" },
  ];
  return <Workspace user={user} organization={org.rows[0]?.name ?? "Workspace"} section="Overview">
    <div className="page-heading"><div><h1>Monitoring overview</h1><p>Track website health, response times, and active incidents.</p></div><span className="time-chip"><Clock3 size={15} /> Last 24 hours</span></div>
    <div className="metrics">{cards.map(({ label, value, detail, icon: Icon, color }) => <article className="panel metric" key={label}>
      <div className="metric-top"><span>{label}</span><span className={`metric-icon ${color}`}><Icon size={17} /></span></div><strong>{value}</strong><small>{detail}</small>
    </article>)}</div>
    <div className="overview-grid">
      <section className="panel"><div className="panel-heading"><div><h2>Response time</h2><p>Hourly average · UTC</p></div><ArrowDownRight size={19} /></div>
        {trend.rows.length === 0 ? <div className="chart-empty"><div className="empty"><Activity size={23} /><strong>No response data yet</strong><span>Results will appear after monitors run.</span></div></div> :
          <div className="chart" aria-label="Hourly average response time">{trend.rows.map((row) => <div key={row.bucket.toISOString()} title={`${time.format(row.bucket)} UTC · ${row.response} ms`} className="chart-column"><div style={{ height: `${Math.max(3, row.response / maximum * 100)}%` }} /><span className="sr-only">{time.format(row.bucket)} UTC, {row.response} ms</span></div>)}</div>}
      </section>
      <section className="panel" id="incidents"><div className="panel-heading"><div><h2>Active incidents</h2><p>Latest open and acknowledged issues</p></div><Link href="/incidents?status=active" aria-label="View active incidents"><Bell size={19} /></Link></div>
        {incidents.rows.length ? <ul className="incident-list">{incidents.rows.map((incident) => <li key={incident.id}><strong>{incident.title}</strong><span>{incident.severity} · {incident.status}</span></li>)}</ul> : <div className="empty"><CheckCircle2 size={23} /><strong>No active incidents</strong><span>Open incidents will appear here.</span></div>}
      </section>
    </div>
    <section className="panel" id="monitors"><div className="panel-heading"><div><h2>Monitors</h2><p>Latest check status across your websites</p></div><span className="time-chip">{stats.total} total</span></div>
      {monitors.rows.length ? <div className="table-scroll"><table><thead><tr><th>Monitor</th><th>Website</th><th>Type</th><th>Status</th><th>HTTP code</th><th>Response time</th><th>Last check (UTC)</th></tr></thead><tbody>
        {monitors.rows.map((monitor) => <tr key={monitor.id}><td><strong>{monitor.name}</strong></td><td>{monitor.website}</td><td className="uppercase">{monitor.type}</td><td><span className={`status-pill ${monitor.is_enabled ? (monitor.last_status ?? "waiting") : "waiting"}`}>{monitor.is_enabled ? (monitor.last_status ?? "Awaiting check") : "Paused"}</span></td><td>{monitor.http_status ?? "—"}</td><td>{monitor.response_time_ms === null ? "—" : `${monitor.response_time_ms} ms`}</td><td>{monitor.last_checked_at ? time.format(monitor.last_checked_at) : <Minus size={15} aria-label="No check yet" />}</td></tr>)}
      </tbody></table></div> : <div className="empty"><Radio size={23} /><strong>No monitors yet</strong><span>The worker creates an HTTP monitor for each active website.</span><Link className="underline" href="/websites">View websites</Link></div>}
    </section>
  </Workspace>;
}

export default function DashboardPage() {
  return <Suspense fallback={<main className="loading">Loading overview…</main>}><DashboardContent /></Suspense>;
}
