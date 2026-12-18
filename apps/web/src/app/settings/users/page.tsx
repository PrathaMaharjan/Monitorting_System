import { redirect } from "next/navigation";
import { Suspense } from "react";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Workspace } from "@/components/workspace";
import UserManagement from "./user-management";

async function UsersContent() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.role !== "administrator") return <main className="p-8"><h1>Access denied</h1></main>;
  const result = await db.query(`SELECT u.id, u.name, u.email, m.role
    FROM organization_members m JOIN users u ON u.id = m.user_id
    WHERE m.organization_id = $1 ORDER BY u.name, u.id`, [user.organization_id]);
  const organization = await db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [user.organization_id]);
  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section="Team"><UserManagement initialUsers={result.rows} currentUserId={user.id} /></Workspace>;
}

export default function UsersPage() {
  return <Suspense fallback={<main className="p-8">Loading…</main>}><UsersContent /></Suspense>;
}
