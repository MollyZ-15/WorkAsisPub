import { appDbPath, dbPath, vaultPath } from "@/lib/env";
import { VaultStore } from "@/lib/vault/store";
import { syncXunji } from "./service";

export async function xunjiSchedulerTick() {
  await syncXunji({ appDb: appDbPath(), store: new VaultStore(vaultPath()), index: dbPath() });
}

export function startXunjiScheduler() {
  const shared = globalThis as typeof globalThis & { workasisXunjiTimer?: ReturnType<typeof setInterval> };
  if (shared.workasisXunjiTimer) return;
  const tick = () => { void xunjiSchedulerTick().catch(() => { /* 配置缺失或本轮失败:下一分钟重试。 */ }); };
  shared.workasisXunjiTimer = setInterval(tick, 60_000);
  shared.workasisXunjiTimer.unref();
  tick();
}
