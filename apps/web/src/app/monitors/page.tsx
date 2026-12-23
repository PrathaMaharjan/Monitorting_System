import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { MonitorTable } from "@/components/monitor-table";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { listMonitors } from "@/lib/monitor-db";

type Props = { searchParams: Promise<{ page?: string | string[] }> };
const pageSize = 25;

function pageLink(page: number) {
  return page === 1 ? "/monitors" : `/monitors?page=${page}`;
}

async function MonitorsContent({ searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/login");

  const { page: rawPage } = await searchParams;
  const page = typeof rawPage === "string" && /^[1-9]\d{0,8}$/.test(rawPage) ? Number(rawPage) : 1;
  const [organization, rows] = await Promise.all([
    db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [user.organization_id]),
    listMonitors(user.organization_id, { limit: pageSize + 1, offset: (page - 1) * pageSize }),
  ]);
  const hasNext = rows.length > pageSize;
  if (page > 1 && rows.length === 0) redirect("/monitors");

  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="Monitors">
    <div className="page-heading">
      <div><h1>Monitors</h1><p>Inspect website and API checks, their schedules, and their latest results.</p></div>
      <div className="flex flex-wrap gap-2">
        <Link className="time-chip" href="/websites">Manage websites</Link>
        <Link className="time-chip" href="/api-monitors">Manage API monitors</Link>
      </div>
    </div>
    <section className="panel" aria-label="All monitors">
      <MonitorTable rows={rows.slice(0, pageSize)} showInterval />
      {(page > 1 || hasNext) && <nav aria-label="Monitor pages" className="flex flex-wrap items-center gap-3 border-t border-slate-200 px-4 py-3 text-sm">
        {page > 1 && <Link className="time-chip" href={pageLink(page - 1)}>Previous</Link>}
        <span>Page {page}</span>
        {hasNext && <Link className="time-chip" href={pageLink(page + 1)}>Next</Link>}
      </nav>}
    </section>
  </Workspace>;
}

export default function MonitorsPage({ searchParams }: Props) {
  return <Suspense fallback={<main className="loading">Loading monitors…</main>}>
    <MonitorsContent searchParams={searchParams} />
  </Suspense>;
}
