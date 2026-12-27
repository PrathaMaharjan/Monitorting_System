import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { infrastructureOverview, infrastructureWebsiteChoices } from "@/lib/infrastructure-db";
import { formatNepalTime } from "@/lib/nepal-time";

const percent = (value: number) => new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(value) + "%";
const usage = (used: number, total: number) => percent(used / total * 100);
const gibibytes = (value: number) => (value / 1024 ** 3).toFixed(1);

function duration(seconds: number) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function Details({ overview }: { overview: NonNullable<Awaited<ReturnType<typeof infrastructureOverview>>> }) {
  const { server, samples } = overview;
  const latest = samples[0];
  const status = !server.is_active ? "Paused" : !server.last_received_at ? "Awaiting first sample" : server.late ? "No recent heartbeat" : "Reporting";
  return <>
    <section className="panel" aria-label="Server status">
      <div className="panel-heading">
        <div><h2>{server.website}</h2>
          {server.last_received_at && <p>Last sample {formatNepalTime(server.last_received_at)} Nepal time</p>}</div>
        <span className={`status-pill ${status === "Reporting" ? "success" : status === "No recent heartbeat" ? "failure" : "waiting"}`}>{status}</span>
      </div>
      {!latest && <div className="empty"><strong>No recent server samples</strong></div>}
    </section>
    {latest && <>
      <section className="metrics" aria-label="Latest readings">
        <article className="panel metric"><div className="metric-top">CPU usage</div><strong>{percent(latest.cpu_percent)}</strong></article>
        <article className="panel metric"><div className="metric-top">Memory usage</div><strong>{usage(latest.memory_used_bytes, latest.memory_total_bytes)}</strong>
          <span>{gibibytes(latest.memory_used_bytes)} of {gibibytes(latest.memory_total_bytes)} GiB</span></article>
        <article className="panel metric"><div className="metric-top">Disk usage</div><strong>{usage(latest.disk_used_bytes, latest.disk_total_bytes)}</strong>
          <span>{gibibytes(latest.disk_used_bytes)} of {gibibytes(latest.disk_total_bytes)} GiB</span></article>
        <article className="panel metric"><div className="metric-top">Server uptime</div><strong>{duration(latest.uptime_seconds)}</strong></article>
      </section>
      <section className="panel" aria-labelledby="server-samples">
        <div className="panel-heading"><h2 id="server-samples">Recent samples</h2></div>
        <div className="table-scroll"><table>
          <thead><tr><th scope="col">Received (Nepal time)</th><th scope="col">CPU</th><th scope="col">Memory</th><th scope="col">Disk</th><th scope="col">Uptime</th></tr></thead>
          <tbody>{samples.map(row => <tr key={row.received_at.toISOString()}>
            <td>{formatNepalTime(row.received_at)}</td><td>{percent(row.cpu_percent)}</td>
            <td>{usage(row.memory_used_bytes, row.memory_total_bytes)}</td><td>{usage(row.disk_used_bytes, row.disk_total_bytes)}</td>
            <td>{duration(row.uptime_seconds)}</td>
          </tr>)}</tbody>
        </table></div>
      </section>
    </>}
  </>;
}

async function Infrastructure() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const [organization, overview] = await Promise.all([
    db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [user.organization_id]),
    infrastructureOverview(user.organization_id),
  ]);
  const setup = !overview && user.role === "administrator";
  const choices = setup ? await infrastructureWebsiteChoices(user.organization_id) : [];
  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="Infrastructure">
    <div className="page-heading"><div><h1>Infrastructure</h1><p>CPU, memory, disk, and uptime reported by your server agent.</p></div></div>
    {overview ? <Details overview={overview} /> : <section className="panel">
      <div className="panel-heading"><div><h2>No server connected</h2>
        {setup && <p>Set INFRA_WEBSITE_ID in the Sitewatch web environment using a website ID below.</p>}</div></div>
      {!!choices.length && <div className="table-scroll"><table>
        <thead><tr><th scope="col">Website</th><th scope="col">Website ID</th></tr></thead>
        <tbody>{choices.map(website => <tr key={website.id}><td>{website.name}</td><td><code>{website.id}</code></td></tr>)}</tbody>
      </table></div>}
    </section>}
  </Workspace>;
}

export default function InfrastructurePage() {
  return <Suspense fallback={<main className="loading">Loading infrastructure…</main>}><Infrastructure /></Suspense>;
}
