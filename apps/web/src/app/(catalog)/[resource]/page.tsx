import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace";
import { currentUser } from "@/lib/auth";
import { catalog, editors, isKind, pageSize, parents, validPage } from "@/lib/catalog";
import { listCatalog, listParents } from "@/lib/catalog-db";
import { db } from "@/lib/db";
import CatalogManager from "./catalog-manager";

type Props = {
  params: Promise<{ resource: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

async function CatalogContent({ params, searchParams }: Props) {
  const { resource } = await params;
  if (!isKind(resource)) notFound();
  const user = await currentUser();
  if (!user) redirect("/login");
  const requested = Number((await searchParams).page ?? 1);
  const page = validPage(requested) ? requested : 1;
  const parent = parents[resource];
  const canEdit = editors.some((role) => role === user.role);
  const [items, options, organization] = await Promise.all([
    listCatalog(resource, user.organization_id, page),
    parent && canEdit ? listParents(parent, user.organization_id) : [],
    db.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [user.organization_id]),
  ]);
  return <Workspace user={user} organization={organization.rows[0]?.name ?? "Workspace"} section={catalog[resource].label}>
    <CatalogManager key={resource + page} kind={resource} items={items.slice(0, pageSize)} options={options}
      page={page} hasMore={items.length > pageSize} canEdit={canEdit} />
  </Workspace>;
}

export default function CatalogPage(props: Props) {
  return <Suspense fallback={<main className="loading">Loading workspace…</main>}><CatalogContent {...props} /></Suspense>;
}
