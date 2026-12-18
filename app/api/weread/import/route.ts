import { appDbPath, vaultPath } from "@/lib/env";
import { VaultStore } from "@/lib/vault/store";
import { importStatus, previewImport, runImport } from "@/lib/weread/import";
import { ImportError } from "@/lib/weread/gateway";
import { isSameOrigin } from "@/lib/same-origin";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
export function GET() {
  try { return Response.json(importStatus(appDbPath()), { headers }); }
  catch { return Response.json({ error: "无法读取同步状态。" }, { status: 500, headers }); }
}
export async function POST(request: Request) {
  if (!isSameOrigin(request, { allowMissingOrigin: true })) return Response.json({ error: "不允许跨站请求。" }, { status: 403, headers });
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "请求须为 JSON。" }, { status: 400, headers });
  const input = body as Record<string, unknown>;
  if (!["preview", "confirm", "sync"].includes(String(input.action))) return Response.json({ error: "未知操作。" }, { status: 400, headers });
  if (input.action === "confirm" && (typeof input.token !== "string" || !Array.isArray(input.ids) || input.ids.length > 20_000 || input.ids.some((id) => typeof id !== "string" || id.length > 256))) return Response.json({ error: "选择格式无效。" }, { status: 400, headers });
  try {
    const store = new VaultStore(vaultPath()), db = appDbPath();
    if (input.action === "preview") return Response.json(await previewImport(store, db), { headers });
    const status = await runImport(store, db, input.action === "confirm" ? { selection: { token: input.token as string, ids: input.ids as string[] } } : { manualRetry: true });
    return Response.json(status, { headers });
  } catch (error) {
    return Response.json({ error: error instanceof ImportError ? error.message : "导入正在进行或暂不可用，请稍后重试。" }, { status: error instanceof ImportError ? 502 : 409, headers });
  }
}
