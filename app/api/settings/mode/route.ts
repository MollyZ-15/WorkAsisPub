import { appDbPath } from "@/lib/env";
import { isMode } from "@/lib/mode";
import { resolveLastMode, setLastMode } from "@/lib/settings/mode";

/**
 * GET/PUT /api/settings/mode — 上次使用的模式。
 *
 * 当前模式由地址推导（见 lib/mode.ts），不在这里读写；本接口只负责「下次打开应用回到哪」。
 */
export async function GET() {
  return Response.json({ mode: resolveLastMode(appDbPath()) });
}

export async function PUT(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const mode = (body as Record<string, unknown> | null)?.mode;
  if (!isMode(mode)) {
    return Response.json(
      { error: "字段 mode 须为 life 或 work" },
      { status: 400 },
    );
  }
  setLastMode(appDbPath(), mode);
  return Response.json({ ok: true, mode });
}
