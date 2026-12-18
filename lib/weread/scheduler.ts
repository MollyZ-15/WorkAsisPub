import "server-only";
import { appDbPath, vaultPath } from "@/lib/env";
import { VaultStore } from "@/lib/vault/store";
import { isDue, runImport } from "./import";

export async function schedulerTick() {
  const db = appDbPath();
  if (isDue(db)) await runImport(new VaultStore(vaultPath()), db);
}
export function startWereadScheduler() {
  const shared = globalThis as typeof globalThis & { workasisWereadTimer?: ReturnType<typeof setInterval> };
  if (shared.workasisWereadTimer) return;
  // Polling only checks persisted due time. No account access until first confirmation.
  const tick = () => { void schedulerTick().catch(() => { /* Missing runtime config or overlapping manual run: retry next tick. */ }); };
  shared.workasisWereadTimer = setInterval(tick, 60_000);
  shared.workasisWereadTimer.unref();
  tick();
}
