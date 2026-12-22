import { requireRole } from "@/lib/authorize";
import { editors, readers, validId } from "@/lib/catalog";
import { listEndpointMonitors, parseEndpoint, saveEndpoint } from "@/lib/endpoint-monitor-db";

export async function GET() {
  const { user, error } = await requireRole(readers);
  if (error) return error;
  return Response.json({ items: await listEndpointMonitors(user.organization_id) });
}

async function save(request: Request, updating: boolean) {
  const { user, error } = await requireRole(editors);
  if (error) return error;
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Use application/json." }, { status: 415 });
  }
  const body = await request.json().catch(() => null);
  const input = parseEndpoint(body);
  const id = updating ? body?.id : undefined;
  if (!input || (updating && !validId(id))) {
    return Response.json({ error: "Check the endpoint path, HTTP codes, and JSON field names." }, { status: 400 });
  }
  const result = await saveEndpoint(user.organization_id, user.id, input, id);
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ id: result.id }, { status: updating ? 200 : 201 });
}

export const POST = (request: Request) => save(request, false);
export const PUT = (request: Request) => save(request, true);
