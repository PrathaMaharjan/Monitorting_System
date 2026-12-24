import { requireRole } from "@/lib/authorize";
import { editors, validId } from "@/lib/catalog";
import { saveDomainExpiry } from "@/lib/domain-db";
import { parseNepalDateTime } from "@/lib/nepal-time";

async function save(request: Request, remove: boolean) {
  const { user, error } = await requireRole(editors);
  if (error) return error;
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Use application/json." }, { status: 415 });
  }
  const body = await request.json().catch(() => null);
  const date = typeof body?.date === "string" ? parseNepalDateTime(`${body.date}T00:00`) : NaN;
  const validRegistrar = body?.registrar === undefined || (typeof body.registrar === "string" && body.registrar.length <= 200);
  if (!validId(body?.id) || (!remove && (!Number.isFinite(date) || !validRegistrar))) {
    return Response.json({ error: "Enter a valid expiry date and a registrar name of at most 200 characters." }, { status: 400 });
  }
  const saved = await saveDomainExpiry(user.organization_id, body.id, user.id, remove ? null : new Date(date).toISOString(),
    typeof body.registrar === "string" ? body.registrar.trim() || null : null);
  return saved ? Response.json({ ok: true }) : Response.json({ error: "Domain not found in this workspace." }, { status: 404 });
}

export const PUT = (request: Request) => save(request, false);
export const DELETE = (request: Request) => save(request, true);
