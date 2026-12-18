import { redirect } from "next/navigation";
import { Suspense } from "react";
import { currentUser } from "@/lib/auth";

async function DashboardContent() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return <main className="mx-auto max-w-4xl px-6 py-12"><h1 className="text-2xl font-semibold">Dashboard</h1><p>Signed in as {user.name}</p><p>Role: {user.role}</p>{user.role === "administrator" && <p><a className="underline" href="/settings/users">Manage users</a></p>}<form action="/api/auth/logout" method="post"><button className="mt-6 underline">Sign out</button></form></main>;
}

export default function DashboardPage() {
  return <Suspense fallback={<main className="p-6">Loading…</main>}><DashboardContent /></Suspense>;
}
