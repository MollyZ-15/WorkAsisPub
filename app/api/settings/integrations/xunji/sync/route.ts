import { appDbPath, dbPath, vaultPath } from "@/lib/env";
import { VaultStore } from "@/lib/vault/store";
import { syncXunji } from "@/lib/xunji/service";

/**
 * POST /api/settings/integrations/xunji/sync — 手动立即同步(force,
 * 忽略到点限制)。未配置 400;其余返回 syncXunji 结果。
 */
export async function POST() {
  const result = await syncXunji({
    appDb: appDbPath(),
    store: new VaultStore(vaultPath()),
    index: dbPath(),
    force: true,
  });
  if (result.state === "unconfigured" || result.state === "pending") {
    return Response.json(result, { status: 400 });
  }
  return Response.json(result);
}
