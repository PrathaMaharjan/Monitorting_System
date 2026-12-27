import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatNepalTime } from "@/lib/nepal-time";

type Issue = { id: string; shortId: string; title: string; level: string | null; count: number | null; lastSeen: string | null; url: string | null };
type Snapshot = {
  website_id: string;
  website: string;
  is_active: boolean;
  sentry_project: string;
  issues: Issue[];
  last_synced_at: Date | null;
  error_message: string | null;
  stale: boolean;
};

const websites = `FROM websites w JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id`;
const date = (value: Date | string) => formatNepalTime(value) + " Nepal time";

function IssueTable({ snapshot }: { snapshot: Snapshot }) {
  const status = !snapshot.is_active ? "Paused" : snapshot.error_message ? "Sync failed" : snapshot.stale ? "Sync overdue" : "Synced";
  const tone = status === "Synced" ? "success" : status === "Sync failed" ? "failure" : "waiting";
  return <section className="panel" aria-label={`Sentry issues for ${snapshot.website}`}>
    <div className="panel-heading">
      <div><h2>{snapshot.website}</h2>
        <p>Sentry project {snapshot.sentry_project}{snapshot.last_synced_at && ` · Last synced ${date(snapshot.last_synced_at)}`}</p></div>
      <span className={`status-pill ${tone}`}>{status}</span>
    </div>
    {snapshot.error_message && <p className="px-4 py-3 text-sm text-red-700">{snapshot.error_message}</p>}
    {!snapshot.issues.length ? <div className="empty"><strong>{snapshot.last_synced_at ? "No unresolved issues in this period" : "No issue data synced yet"}</strong></div> :
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">Issue</th><th scope="col">Level</th><th scope="col">Events</th><th scope="col">Last seen (Nepal time)</th></tr></thead>
        <tbody>{snapshot.issues.map(issue => <tr key={issue.id}>
          <td className="min-w-60 whitespace-normal">
            {issue.url ? <a className="font-semibold underline" href={issue.url} target="_blank" rel="noopener noreferrer">{issue.title}</a> :
              <strong>{issue.title}</strong>}
            <p className="text-xs text-slate-600">{issue.shortId}</p>
          </td>
          <td className="capitalize">{issue.level ?? "—"}</td>
          <td>{issue.count === null ? "—" : issue.count.toLocaleString("en")}</td>
          <td>{issue.lastSeen ? formatNepalTime(issue.lastSeen) : "—"}</td>
        </tr>)}</tbody>
      </table></div>}
  </section>;
}

async function ApplicationErrors() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const params = [user.organization_id];
  const [organization, snapshots] = await Promise.all([
    db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", params),
    db.query<Snapshot>(`SELECT w.id AS website_id, w.name AS website, w.is_active, s.sentry_project, s.issues,
      s.last_synced_at, s.error_message, (s.last_synced_at IS NULL OR s.last_synced_at < now() - interval '15 minutes') AS stale
      ${websites} JOIN sentry_issue_snapshots s ON s.website_id = w.id AND s.organization_id = c.organization_id
      WHERE c.organization_id = $1 AND w.archived_at IS NULL ORDER BY lower(w.name), w.id`, params),
  ]);
  const setup = user.role === "administrator" && !snapshots.rows.length;
  const sites = setup ? (await db.query<{ id: string; name: string }>(`SELECT w.id, w.name ${websites}
      WHERE c.organization_id = $1 AND w.is_active AND w.archived_at IS NULL ORDER BY lower(w.name), w.id`, params)).rows : [];

  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="Application errors">
    <div className="page-heading"><div><h1>Application errors</h1><p>Latest 50 unresolved Sentry issues seen in the past 14 days.</p></div></div>
    {!!snapshots.rows.length ? snapshots.rows.map(snapshot => <IssueTable key={snapshot.website_id} snapshot={snapshot} />) :
      <section className="panel">
        <div className="panel-heading"><div><h2>No Sentry project synced yet</h2>
          {setup && <p>Set the Sentry values in the worker’s private environment and restart it. Use the website ID below for SENTRY_WEBSITE_ID.</p>}
        </div></div>
        {sites.length > 0 && <div className="table-scroll"><table>
          <thead><tr><th scope="col">Website</th><th scope="col">Website ID</th></tr></thead>
          <tbody>{sites.map(site => <tr key={site.id}><td>{site.name}</td><td><code>{site.id}</code></td></tr>)}</tbody>
        </table></div>}
      </section>}
  </Workspace>;
}

export default function ApplicationErrorsPage() {
  return <Suspense fallback={<main className="loading">Loading application errors…</main>}><ApplicationErrors /></Suspense>;
}
