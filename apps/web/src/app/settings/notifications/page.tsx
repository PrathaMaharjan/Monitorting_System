import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { notificationSettings } from "@/lib/notification-db";
import NotificationManager from "./notification-manager";

async function Content() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const organization = await db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [user.organization_id]);
  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="Email alerts">
    {user.role === "administrator" ? <NotificationManager {...await notificationSettings(user.organization_id)} />
      : <div className="panel empty"><h1>Access denied</h1><p>Only administrators can manage email alerts.</p></div>}
  </Workspace>;
}

export default function NotificationsPage() {
  return <Suspense fallback={<main className="loading">Loading email alerts…</main>}><Content /></Suspense>;
}
