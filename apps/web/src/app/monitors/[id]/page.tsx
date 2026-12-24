import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { validId } from "@/lib/catalog";
import { db } from "@/lib/db";
import { domainCheckLabel } from "@/lib/domain-display";
import { monitorHistory } from "@/lib/monitor-db";
import { formatNepalTime } from "@/lib/nepal-time";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ before?: string | string[] }>;
};
const pageSize = 25;

async function HistoryContent({ params, searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const [{ id }, { before: cursor }] = await Promise.all([params, searchParams]);
  if (!validId(id)) notFound();

  const before = validId(cursor) ? cursor : null;
  const [history, organization] = await Promise.all([
    monitorHistory(user.organization_id, id, before, pageSize + 1),
    db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [user.organization_id]),
  ]);
  if (!history) notFound();
  const { monitor, checks } = history;
  const ssl = monitor.type === "ssl";
  const domain = monitor.type === "domain";
  const href = `/monitors/${monitor.id}`;
  const next = checks.length > pageSize ? checks[pageSize - 1].id : null;

  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="Monitors">
    <div className="page-heading">
      <div>
        <h1>{monitor.name}</h1>
        <p>{monitor.website} · {monitor.type.toUpperCase()} · {monitor.archived ? "Archived" : `Every ${monitor.interval_seconds} s`}</p>
      </div>
      <Link className="time-chip" href="/monitors">All monitors</Link>
    </div>
    <section className="panel" aria-labelledby="check-history">
      <div className="panel-heading"><h2 id="check-history">Check history</h2></div>
      {checks.length ? <div className="table-scroll">
        <table>
          <thead><tr>
            <th scope="col">Checked at (Nepal time)</th>
            <th scope="col">Status</th>
            {domain ? <><th scope="col">Registered domain</th><th scope="col">Registrar</th></> :
              ssl ? <th scope="col">Issuer</th> : <th scope="col">HTTP code</th>}
            {(ssl || domain) && <th scope="col">Expires (Nepal time)</th>}
            {!domain && <th scope="col">{ssl ? "Handshake time" : "Response time"}</th>}
            <th scope="col">Details</th>
          </tr></thead>
          <tbody>{checks.slice(0, pageSize).map((check) => <tr key={check.id}>
            <td><time dateTime={check.checked_at.toISOString()}>{formatNepalTime(check.checked_at)}</time></td>
            <td><span className={`status-pill ${domain && check.status === "success" && !check.expires_at ? "waiting" : check.status}`}>
              {domain ? domainCheckLabel(check.domain_state, check.status) : check.status}</span></td>
            {domain ? <><td>{check.domain ?? "—"}</td><td>{check.registrar ?? "—"}</td></> :
              <td>{(ssl ? check.issuer : check.http_status) ?? "—"}</td>}
            {(ssl || domain) && <td>{check.expires_at ? formatNepalTime(check.expires_at) : "—"}</td>}
            {!domain && <td>{check.response_time_ms === null ? "—" : `${check.response_time_ms} ms`}</td>}
            <td className="min-w-48 whitespace-normal">{check.error_message ?? "—"}</td>
          </tr>)}</tbody>
        </table>
      </div> : <div className="empty"><strong>{before ? "No older checks" : "No checks recorded yet"}</strong></div>}
      {(before || next) && <nav aria-label="Check history pages" className="flex flex-wrap gap-3 border-t border-slate-200 px-4 py-3">
        {before && <Link className="time-chip" href={href}>Latest checks</Link>}
        {next && <Link className="time-chip" href={`${href}?before=${next}`}>Older checks</Link>}
      </nav>}
    </section>
  </Workspace>;
}

export default function MonitorHistoryPage(props: Props) {
  return <Suspense fallback={<main className="loading">Loading check history…</main>}>
    <HistoryContent {...props} />
  </Suspense>;
}
