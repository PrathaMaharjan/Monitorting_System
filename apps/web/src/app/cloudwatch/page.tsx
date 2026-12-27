import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { infrastructureWebsiteChoices } from "@/lib/infrastructure-db";
import { formatNepalTime } from "@/lib/nepal-time";

type Point = { time: string; cpu: number | null; networkIn: number | null; networkOut: number | null; statusFailed: number | null };
type Snapshot = {
  website_id: string; website: string; is_active: boolean; aws_region: string; instance_id: string; points: Point[];
  last_synced_at: Date | null; error_message: string | null; stale: boolean;
};

const number = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
function traffic(bytes: number | null) {
  if (bytes === null) return "—";
  if (bytes >= 1024 * 1024) return `${number.format(bytes / (1024 * 1024))} MiB`;
  if (bytes >= 1024) return `${number.format(bytes / 1024)} KiB`;
  return `${number.format(bytes)} B`;
}

function InstanceMetrics({ snapshot }: { snapshot: Snapshot }) {
  const status = !snapshot.is_active ? "Paused" : snapshot.error_message ? "Sync failed" : snapshot.stale ? "Sync overdue" :
    snapshot.points.length ? "Synced" : "No metrics yet";
  const tone = status === "Synced" ? "success" : status === "Sync failed" ? "failure" : "waiting";
  return <section className="panel" aria-label={`CloudWatch metrics for ${snapshot.website}`}>
    <div className="panel-heading">
      <div><h2>{snapshot.website}</h2>
        <p>{snapshot.instance_id} · {snapshot.aws_region}
          {snapshot.last_synced_at && ` · Last synced ${formatNepalTime(snapshot.last_synced_at)} Nepal time`}</p>
      </div>
      <span className={`status-pill ${tone}`}>{status}</span>
    </div>
    {snapshot.error_message && <p className="px-4 py-3 text-sm text-red-700">{snapshot.error_message}</p>}
    {!snapshot.points.length ? <div className="empty"><strong>No CloudWatch metrics to display</strong></div> :
      <div className="table-scroll"><table>
        <thead><tr>
          <th scope="col">Five-minute period (Nepal time)</th><th scope="col">Avg. CPU</th>
          <th scope="col">Network in</th><th scope="col">Network out</th><th scope="col">AWS status checks</th>
        </tr></thead>
        <tbody>{snapshot.points.map(point => <tr key={point.time}>
          <td><time dateTime={point.time}>{formatNepalTime(point.time)}</time></td>
          <td>{point.cpu === null ? "—" : `${number.format(point.cpu)}%`}</td>
          <td>{traffic(point.networkIn)}</td><td>{traffic(point.networkOut)}</td>
          <td>{point.statusFailed === null ? "—" : <span className={`status-pill ${point.statusFailed ? "failure" : "success"}`}>
            {point.statusFailed ? "Failed" : "Passed"}</span>}</td>
        </tr>)}</tbody>
      </table></div>}
  </section>;
}

async function CloudWatch() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const params = [user.organization_id];
  const [organization, snapshots] = await Promise.all([
    db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", params),
    db.query<Snapshot>(`SELECT w.id AS website_id, w.name AS website, w.is_active, s.aws_region, s.instance_id, s.points,
      s.last_synced_at, s.error_message, (s.last_synced_at IS NULL OR s.last_synced_at < now() - interval '15 minutes') AS stale
      FROM websites w JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
      JOIN cloudwatch_snapshots s ON s.website_id = w.id AND s.organization_id = c.organization_id
      WHERE c.organization_id = $1 AND w.archived_at IS NULL ORDER BY lower(w.name), w.id`, params),
  ]);
  const setup = user.role === "administrator" && snapshots.rows.length === 0;
  const sites = setup ? await infrastructureWebsiteChoices(user.organization_id) : [];
  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="AWS CloudWatch">
    <div className="page-heading"><div><h1>AWS CloudWatch</h1><p>EC2 CPU, network traffic, and AWS status checks for the past hour.</p></div></div>
    {snapshots.rows.length ? snapshots.rows.map(snapshot => <InstanceMetrics key={snapshot.website_id} snapshot={snapshot} />) :
      <section className="panel">
        <div className="panel-heading"><div><h2>No EC2 instance synced yet</h2>
          {setup && <p>Set the instance ID, AWS region, and website ID in the worker’s environment to connect CloudWatch.</p>}
        </div></div>
        {!!sites.length && <div className="table-scroll"><table>
          <thead><tr><th scope="col">Website</th><th scope="col">Website ID</th></tr></thead>
          <tbody>{sites.map(site => <tr key={site.id}><td>{site.name}</td><td><code>{site.id}</code></td></tr>)}</tbody>
        </table></div>}
      </section>}
  </Workspace>;
}

export default function CloudWatchPage() {
  return <Suspense fallback={<main className="loading">Loading CloudWatch metrics…</main>}><CloudWatch /></Suspense>;
}
