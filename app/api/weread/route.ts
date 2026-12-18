import { VaultStore } from "@/lib/vault/store";
import { appDbPath, vaultPath } from "@/lib/env";
import { syncWeread, wereadStatus } from "@/lib/weread/sync";
import { isSameOrigin } from "@/lib/same-origin";

/** Read-only status; background synchronization is owned by instrumentation. */
export async function GET() {
  return Response.json(wereadStatus(appDbPath()));
}

/** POST /api/weread — 立即强制同步一次(状态灯旁的「手动同步」按钮)。 */
export async function POST(request: Request) {
  if (!isSameOrigin(request, { allowMissingOrigin: true })) return Response.json({ error: "不允许跨站请求。" }, { status: 403 });
  const store = new VaultStore(vaultPath());
  try {
   const result = await syncWeread(store, appDbPath(), { manualRetry: true });
  return Response.json(wereadStatus(appDbPath()), {
    status: result.state === "error" ? 502 : 200,
  });
  } catch { return Response.json({ error: "同步正在进行或暂不可用，请稍后重试。" }, { status: 409 }); }
}
