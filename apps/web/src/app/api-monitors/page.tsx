import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { editors } from "@/lib/catalog";
import { db } from "@/lib/db";
import { listEndpointMonitors, listEndpointWebsites } from "@/lib/endpoint-monitor-db";
import EndpointManager from "./endpoint-manager";

async function Content() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const canEdit = editors.some((role) => role === user.role);
  const [items, websites, organization] = await Promise.all([
    listEndpointMonitors(user.organization_id),
    canEdit ? listEndpointWebsites(user.organization_id) : [],
    db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [user.organization_id]),
  ]);
  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="API monitors">
    <EndpointManager items={items} websites={websites} canEdit={canEdit} />
  </Workspace>;
}

export default function ApiMonitorsPage() {
  return <Suspense fallback={<main className="loading">Loading API monitors…</main>}><Content /></Suspense>;
}
