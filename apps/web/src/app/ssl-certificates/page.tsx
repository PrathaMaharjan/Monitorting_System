import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatNepalTime } from "@/lib/nepal-time";

type CertificateRow = {
  website_id: string;
  website: string;
  id: string | null;
  active: boolean;
  status: string | null;
  checked_at: Date | null;
  expires_at: Date | null;
  days_left: number | null;
  issuer: string | null;
  error: string | null;
};

async function Certificates() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const parameters = [user.organization_id];
  const [organization, certificates] = await Promise.all([
    db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", parameters),
    db.query<CertificateRow>(`SELECT w.id AS website_id, w.name AS website, m.id,
      w.is_active AND COALESCE(m.is_enabled, true) AS active,
      m.last_status AS status, m.last_checked_at AS checked_at, m.ssl_expires_at AS expires_at,
      ceil(extract(epoch FROM (m.ssl_expires_at - now())) / 86400)::int AS days_left,
      r.response_metadata->>'issuer' AS issuer, r.error_message AS error
      FROM websites w JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
      LEFT JOIN monitors m ON m.website_id = w.id AND m.type = 'ssl' AND m.archived_at IS NULL AND m.target_url = w.base_url
      LEFT JOIN LATERAL (SELECT response_metadata, error_message FROM check_results
        WHERE monitor_id = m.id AND checked_at = m.last_checked_at ORDER BY id DESC LIMIT 1) r ON true
      WHERE c.organization_id = $1 AND w.archived_at IS NULL AND w.base_url LIKE 'https://%'
      ORDER BY lower(w.name), w.id`, parameters),
  ]);

  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="SSL certificates">
    <div className="page-heading">
      <div><h1>SSL certificates</h1><p>Sitewatch checks certificates for active HTTPS websites every six hours.</p></div>
      {user.role === "administrator" && <Link className="time-chip" href="/settings/notifications">Manage email reminders</Link>}
    </div>
    <section aria-label="Certificates" className="panel table-scroll">
      {!certificates.rows.length ? <div className="empty"><strong>No HTTPS websites yet</strong><Link className="underline" href="/websites">View websites</Link></div> :
        <table>
          <thead><tr><th scope="col">Website</th><th scope="col">Certificate status</th><th scope="col">Issuer</th>
            <th scope="col">Expires (Nepal time)</th><th scope="col">Days left</th><th scope="col">Last check (Nepal time)</th></tr></thead>
          <tbody>{certificates.rows.map((item) => {
            const status = !item.active ? "Paused" : item.days_left !== null && item.days_left <= 0 ? "Expired" :
              item.status === "success" ? (item.days_left !== null && item.days_left <= 30 ? "Expiring soon" : "Valid") :
              item.status === "failure" ? "Failed" : item.status === "timeout" ? "Timed out" : "Awaiting check";
            const tone = status === "Valid" ? "success" : ["Expired", "Failed", "Timed out"].includes(status) ? "failure" :
              status === "Expiring soon" ? "amber" : "waiting";
            return <tr key={item.website_id}>
              <td>{item.id ? <Link className="font-semibold underline" href={`/monitors/${item.id}`}>{item.website}</Link> : item.website}</td>
              <td><span className={`status-pill ${tone}`}>{status}</span>
                {item.error && <p className="mt-1 max-w-64 whitespace-normal text-xs">{item.error}</p>}</td>
              <td>{item.issuer ?? "—"}</td><td>{item.expires_at ? formatNepalTime(item.expires_at) : "—"}</td>
              <td>{item.days_left === null ? "—" : Math.max(0, item.days_left)}</td>
              <td>{item.checked_at ? formatNepalTime(item.checked_at) : "—"}</td>
            </tr>;
          })}</tbody>
        </table>}
    </section>
  </Workspace>;
}

export default function SslCertificatesPage() {
  return <Suspense fallback={<main className="loading">Loading SSL certificates…</main>}><Certificates /></Suspense>;
}
