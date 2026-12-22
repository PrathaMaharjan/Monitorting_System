import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { editors, validId, validPage } from "@/lib/catalog";
import { db } from "@/lib/db";
import { incidentFilterOptions, listIncidents, maintenanceData } from "@/lib/incident-db";
import IncidentManager from "./incident-manager";
import MaintenanceManager from "./maintenance-manager";

type Props = { searchParams: Promise<{ view?: string; status?: string; severity?: string; website?: string; client?: string; page?: string }> };

async function Content({ searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const values = await searchParams;
  const maintenance = values.view === "maintenance";
  const filters = {
    status: values.status && ["all", "active", "open", "acknowledged", "resolved"].includes(values.status) ? values.status : "all",
    severity: values.severity && ["critical", "warning", "info"].includes(values.severity) ? values.severity : "",
    website: validId(values.website) ? values.website : "",
    client: validId(values.client) ? values.client : "",
  };
  const requested = Number(values.page ?? 1);
  const page = validPage(requested) ? requested : 1;
  const canEdit = editors.some((role) => role === user.role);
  const organization = await db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [user.organization_id]);
  const [items, options, windows] = await Promise.all([
    maintenance ? [] : listIncidents(user.organization_id, filters, page),
    maintenance ? { websites: [], clients: [] } : incidentFilterOptions(user.organization_id),
    maintenance ? maintenanceData(user.organization_id) : null,
  ]);
  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="Incidents">
    <div className="page-heading"><div><h1>{maintenance ? "Maintenance windows" : "Incidents"}</h1>
      <p>{maintenance ? "Pause scheduled checks during planned work." : "Track monitor failures, recovery, and investigation notes."}</p>
    </div></div>
    <nav className="flex flex-wrap gap-2" aria-label="Incident views">
      <Link aria-current={!maintenance ? "page" : undefined} className={!maintenance ? "primary-button" : "time-chip"} href="/incidents">Incidents</Link>
      <Link aria-current={maintenance ? "page" : undefined} className={maintenance ? "primary-button" : "time-chip"} href="/incidents?view=maintenance">Maintenance windows</Link>
    </nav>
    {windows ? <MaintenanceManager {...windows} canEdit={canEdit} /> :
      <IncidentManager items={items.slice(0, 20)} page={page} hasMore={items.length > 20} filters={filters} options={options} canEdit={canEdit} />}
  </Workspace>;
}

export default function IncidentsPage(props: Props) {
  return <Suspense fallback={<main className="loading">Loading incidents…</main>}><Content {...props} /></Suspense>;
}
