import { requireRole } from "@/lib/authorize";
import { validId } from "@/lib/catalog";
import { parseChannel, saveChannel } from "@/lib/notification-db";

async function save(request: Request, editing: boolean) {
  const { user, error } = await requireRole(["administrator"]);
  if (error) return error;
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Use application/json." }, { status: 415 });
  }
  const body = await request.json().catch(() => null);
  const input = parseChannel(body);
  const id = editing ? body?.id : undefined;
  if (!input || (editing && !validId(id))) {
    return Response.json({ error: "Enter an email address and choose at least one alert type for an enabled recipient." }, { status: 400 });
  }
  try {
    const saved = await saveChannel(user.organization_id, user.id, input, id);
    if (!saved) return Response.json({ error: "Recipient not found." }, { status: 404 });
    return Response.json({ id: saved }, { status: editing ? 200 : 201 });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "23505") {
      return Response.json({ error: "This email address already has alert settings." }, { status: 409 });
    }
    throw error;
  }
}

export const POST = (request: Request) => save(request, false);
export const PUT = (request: Request) => save(request, true);
