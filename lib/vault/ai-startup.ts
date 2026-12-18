import path from "node:path";
import { appDbPath, vaultPath } from "@/lib/env";
import { reconcileVaultAi } from "./ai-setup";
import { beginVaultSwitch, cancelVaultSwitch, finishVaultSwitch } from "@/lib/agent/vault-context";

export async function initializeCurrentVaultAi(): Promise<void> {
  try {
    const db = appDbPath();
    const owner = beginVaultSwitch(db);
    try {
      const root = path.resolve(vaultPath());
      // 本地可写(含镜像):reconcile 落盘,不一致就覆盖到当前版本。
      const status = await reconcileVaultAi(root);
      finishVaultSwitch(db, root, status, owner);
      if (!status.ready) console.error(`[vault-ai] ${status.error}`);
    } finally { cancelVaultSwitch(db, owner); }
  } catch (error) {
    console.error("[vault-ai] 初始化暂停:", error);
  }
}
