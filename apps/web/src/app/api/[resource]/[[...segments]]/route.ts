import { requireRole } from "@/lib/authorize";
import { editors, readers, isKind, validId, validPage, pageSize } from "@/lib/catalog";
import { changeCatalog, listCatalog, parseCatalog } from "@/lib/catalog-db";

type Context = { params: Promise<{ resource: string; segments?: string[] }> };
const fail = (error: string, status: number) => Response.json({ error }, { status });

async function target(context: Context) {
  const { resource, segments = [] } = await context.params;
  if (!isKind(resource) || segments.length > 1) return null;
  return { resource, id: segments[0] as string | undefined };
}

export async function GET(request: Request, context: Context) {
  const { user, error } = await requireRole(readers);
  if (error) return error;
  const selected = await target(context);
  if (!selected) return fail("Not found", 404);
  const { resource, id } = selected;
  if (id && !validId(id)) return fail("Invalid ID", 400);

  const page = Number(new URL(request.url).searchParams.get("page") ?? 1);
  if (!validPage(page)) return fail("Invalid page", 400);
  const rows = await listCatalog(resource, user.organization_id, page, id);
  if (id) return rows[0] ? Response.json(rows[0]) : fail("Not found", 404);
  return Response.json({ items: rows.slice(0, pageSize), page, hasMore: rows.length > pageSize });
}

async function mutate(request: Request, context: Context, action: "create" | "update" | "delete") {
  const { user, error } = await requireRole(editors);
  if (error) return error;
  const selected = await target(context);
  if (!selected) return fail("Not found", 404);
  const { resource, id } = selected;
  if (action === "create" ? Boolean(id) : !id) return fail("Not found", 404);
  if (id && !validId(id)) return fail("Invalid ID", 400);
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return fail("Use application/json", 415);
  }

  try {
    if (action === "delete" && id) {
      const removed = await changeCatalog(resource, user.organization_id, user.id, { action, id });
      return removed ? new Response(null, { status: 204 }) : fail("Not found", 404);
    }
    const input = parseCatalog(resource, await request.json().catch(() => null), action === "update");
    if (!input) return fail("Check the required fields and use an HTTP or HTTPS URL for websites.", 400);
    const changed = await changeCatalog(resource, user.organization_id, user.id,
      id ? { action: "update", id, input } : { action: "create", input });
    if (!changed) return fail("Record or parent not found", 404);
    return Response.json({ id: changed }, { status: id ? 200 : 201 });
  } catch (failure) {
    if (typeof failure === "object" && failure && "code" in failure && failure.code === "23503") {
      return fail("This record is linked to other records. Remove those links before trying again.", 409);
    }
    throw failure;
  }
}

export const POST = (request: Request, context: Context) => mutate(request, context, "create");
export const PUT = (request: Request, context: Context) => mutate(request, context, "update");
export const DELETE = (request: Request, context: Context) => mutate(request, context, "delete");
