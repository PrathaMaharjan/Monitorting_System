import { requireRole } from "@/lib/authorize";
import { editors, validId } from "@/lib/catalog";
import { changeIncident } from "@/lib/incident-db";

export async function PATCH(request: Request) {
  const { user, error } = await requireRole(editors);
  if (error) return error;
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Use application/json." }, { status: 415 });
  }
  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (!validId(body?.id) || (action !== "acknowledge" && action !== "resolve" && action !== "note")) {
    return Response.json({ error: "Invalid incident action." }, { status: 400 });
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (action === "note" && (!note || note.length > 2000)) {
    return Response.json({ error: "Enter a note of 1 to 2,000 characters." }, { status: 400 });
  }
  const message = action === "note" ? `${user.name}: ${note}` :
    `${user.name} ${action === "acknowledge" ? "acknowledged" : "manually resolved"} the incident.`;
  const changed = await changeIncident(user.organization_id, body.id, action, message);
  return changed ? Response.json({ ok: true }) : Response.json({ error: "Incident not found or status already changed." }, { status: 404 });
}
