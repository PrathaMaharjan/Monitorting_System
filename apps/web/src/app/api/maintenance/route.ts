import { requireRole } from "@/lib/authorize";
import { editors, validId } from "@/lib/catalog";
import { endMaintenance, scheduleMaintenance } from "@/lib/incident-db";

async function editor(request: Request) {
  const result = await requireRole(editors);
  if (result.error) return result;
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return { user: null, error: Response.json({ error: "Use application/json." }, { status: 415 }) };
  }
  return result;
}

export async function POST(request: Request) {
  const { user, error } = await editor(request);
  if (error) return error;
  const body = await request.json().catch(() => null);
  const starts = typeof body?.starts === "string" ? Date.parse(body.starts) : NaN;
  const ends = typeof body?.ends === "string" ? Date.parse(body.ends) : NaN;
  const description = body?.description ?? "";
  if (!validId(body?.website) || !Number.isFinite(starts) || !Number.isFinite(ends) ||
    ends <= starts || ends <= Date.now() || typeof description !== "string" || description.length > 500) {
    return Response.json({ error: "Choose a website and an end time after the start time and now." }, { status: 400 });
  }
  const added = await scheduleMaintenance(user.organization_id, user.id, body.website, description.trim(),
    new Date(starts).toISOString(), new Date(ends).toISOString());
  return added ? Response.json({ ok: true }, { status: 201 }) : Response.json({ error: "Website not found." }, { status: 404 });
}

export async function DELETE(request: Request) {
  const { user, error } = await editor(request);
  if (error) return error;
  const body = await request.json().catch(() => null);
  if (!validId(body?.id)) return Response.json({ error: "Invalid window ID." }, { status: 400 });
  const changed = await endMaintenance(user.organization_id, user.id, body.id);
  return changed ? Response.json({ ok: true }) : Response.json({ error: "Window not found or already ended." }, { status: 404 });
}
