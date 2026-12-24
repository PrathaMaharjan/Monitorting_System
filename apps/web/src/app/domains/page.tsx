import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { editors, validId } from "@/lib/catalog";
import { db } from "@/lib/db";
import { domainCheckLabel } from "@/lib/domain-display";
import { formatNepalTime } from "@/lib/nepal-time";
import DomainExpiryForm from "./domain-expiry-form";

type Props = { searchParams: Promise<{ edit?: string | string[] }> };

type DomainRow = {
  website_id: string;
  website: string;
  id: string | null;
  active: boolean;
  status: string | null;
  state: string | null;
  domain: string | null;
  registrar: string | null;
  registry_status: string | null;
  expiry_source: string | null;
  manual_date: string | null;
  manual_registrar: string | null;
  expires_at: Date | null;
  days_left: number | null;
  checked_at: Date | null;
  error: string | null;
};

async function Domains({ searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const canEdit = editors.some(role => role === user.role);
  const { edit } = await searchParams;
  const params = [user.organization_id];
  const [organization, domains] = await Promise.all([
    db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", params),
    db.query<DomainRow>(`SELECT w.id AS website_id, w.name AS website, m.id,
      w.is_active AND COALESCE(m.is_enabled, true) AS active,
      m.last_status AS status, m.last_checked_at AS checked_at, COALESCE(o.expires_at, m.domain_expires_at) AS expires_at,
      ceil(extract(epoch FROM (COALESCE(o.expires_at, m.domain_expires_at) - now())) / 86400)::int AS days_left,
      r.response_metadata->>'state' AS state, m.registered_domain AS domain,
      COALESCE(o.registrar, r.response_metadata->>'registrar') AS registrar, r.response_metadata->>'registryStatus' AS registry_status,
      CASE WHEN o.expires_at IS NOT NULL THEN 'Manual' ELSE r.response_metadata->>'expirySource' END AS expiry_source,
      to_char(o.expires_at AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD') AS manual_date, o.registrar AS manual_registrar,
      CASE WHEN o.expires_at IS NULL THEN r.error_message END AS error
      FROM websites w JOIN projects p ON p.id = w.project_id JOIN clients c ON c.id = p.client_id
      LEFT JOIN monitors m ON m.website_id = w.id AND m.type = 'domain' AND m.archived_at IS NULL AND m.target_url = w.base_url
      LEFT JOIN domain_expiry_overrides o ON o.organization_id = c.organization_id AND o.domain_name = m.registered_domain
      LEFT JOIN LATERAL (SELECT response_metadata, error_message FROM check_results
        WHERE monitor_id = m.id AND checked_at = m.last_checked_at ORDER BY id DESC LIMIT 1) r ON true
      WHERE c.organization_id = $1 AND w.archived_at IS NULL ORDER BY lower(w.name), w.id`, params),
  ]);
  const editing = canEdit && validId(edit) ? domains.rows.find(item => item.id === edit) : undefined;

  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="Domain expiration">
    <div className="page-heading"><div>
      <h1>Domain expiration</h1>
      <p>Sitewatch checks public registration records for active websites every 24 hours.</p>
    </div>{user.role === "administrator" && <Link className="time-chip" href="/settings/notifications">Manage email reminders</Link>}</div>
    {editing?.id && editing.domain && <DomainExpiryForm key={editing.id} id={editing.id} domain={editing.domain}
      date={editing.manual_date} registrar={editing.manual_registrar} />}
    <section aria-label="Domain registrations" className="panel table-scroll">
      {!domains.rows.length ? <div className="empty"><strong>No websites yet</strong><Link className="underline" href="/websites">View websites</Link></div> :
        <table>
          <thead><tr><th scope="col">Website</th><th scope="col">Registered domain</th><th scope="col">Status</th><th scope="col">Registrar</th>
            <th scope="col">Expires (Nepal time)</th><th scope="col">Days left</th><th scope="col">Last check (Nepal time)</th>
            {canEdit && <th scope="col">Actions</th>}</tr></thead>
          <tbody>{domains.rows.map((item) => {
            const status = !item.active ? "Paused" : item.days_left !== null
              ? (item.days_left <= 0 ? "Expired" : item.days_left <= 30 ? "Expiring soon" : "Registered")
              : domainCheckLabel(item.state, item.status);
            const tone = status === "Registered" ? "success" : status === "Expiring soon" ? "amber" :
              ["Expired", "Lookup failed", "Timed out"].includes(status) ? "failure" : "waiting";
            return <tr key={item.website_id}>
              <td>{item.id ? <Link className="font-semibold underline" href={`/monitors/${item.id}`}>{item.website}</Link> : item.website}</td>
              <td>{item.domain ?? "—"}</td>
              <td><span className={`status-pill ${tone}`}>{status}</span>
                {(item.error || item.registry_status) && <p className="mt-1 max-w-64 whitespace-normal text-xs">{item.error ?? item.registry_status}</p>}</td>
              <td>{item.registrar ?? "—"}</td>
              <td>{item.manual_date ?? (item.expires_at ? formatNepalTime(item.expires_at) : "—")}
                {item.expiry_source && <span className="block text-xs text-slate-600">{item.expiry_source} date</span>}</td>
              <td>{item.days_left === null ? "—" : Math.max(0, item.days_left)}</td>
              <td>{item.checked_at ? formatNepalTime(item.checked_at) : "—"}</td>
              {canEdit && <td>{item.id && item.domain && <Link className="underline" href={`/domains?edit=${item.id}`}>
                {item.manual_date ? "Edit date" : "Set date"}</Link>}</td>}
            </tr>;
          })}</tbody>
        </table>}
    </section>
  </Workspace>;
}

export default function DomainsPage(props: Props) {
  return <Suspense fallback={<main className="loading">Loading domain registrations…</main>}><Domains {...props} /></Suspense>;
}
