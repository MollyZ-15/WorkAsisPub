import { auth } from "@/auth";
import { appDbPath } from "@/lib/env";
import { hiddenCalendarReminders, setCalendarReminderHidden } from "@/lib/settings/reminders";

export const runtime = "nodejs";

export async function GET() {
  if (!(await auth())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return Response.json({ hidden: hiddenCalendarReminders(appDbPath()) });
}

export async function PUT(request: Request) {
  if (!(await auth())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || Array.isArray(body) || typeof body !== "object" ||
      Object.keys(body).some(key => !["id", "hidden"].includes(key)) ||
      typeof body.id !== "string" || !body.id.trim() || body.id.length > 256 ||
      /[\x00-\x1f\x7f]/.test(body.id) || typeof body.hidden !== "boolean")
    return Response.json({ error: "Invalid reminder preference" }, { status: 400 });
  setCalendarReminderHidden(appDbPath(), body.id, body.hidden);
  return Response.json({ ok: true });
}
