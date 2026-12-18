import { appDbPath } from "@/lib/env";
import { resolveDisplayName, setProfileValue } from "@/lib/settings/profile";

/**
 * GET/PUT /api/settings/profile — 个人资料(首页称呼)。
 * PUT 传空字符串 = 清除(回落 USER_NAME env)。
 */
export async function GET() {
  return Response.json({ name: resolveDisplayName(appDbPath()) ?? "" });
}

export async function PUT(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const name = (body as Record<string, unknown> | null)?.name;
  if (typeof name !== "string") {
    return Response.json({ error: "字段 name 须为字符串" }, { status: 400 });
  }
  const trimmed = name.trim();
  if (trimmed.length > 32) {
    return Response.json({ error: "称呼最长 32 个字符" }, { status: 400 });
  }
  setProfileValue(appDbPath(), "displayName", trimmed);
  return Response.json({ ok: true, name: trimmed });
}
