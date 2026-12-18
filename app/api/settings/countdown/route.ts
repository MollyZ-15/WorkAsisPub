import { auth } from "@/auth";
import { parseCountdown } from "@/lib/dashboard/countdown";
import { appDbPath } from "@/lib/env";
import { saveCountdown } from "@/lib/settings/countdown";

export async function PUT(request: Request) {
  if (!(await auth())) return Response.json({ error: "请重新登录" }, { status: 401 });
  const countdown = parseCountdown(await request.json().catch(() => null));
  if (!countdown) return Response.json({ error: "请填写有效的名称和目标日期" }, { status: 400 });
  saveCountdown(appDbPath(), countdown);
  return Response.json(countdown);
}
