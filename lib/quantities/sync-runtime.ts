import { bbdcService } from "../bbdc/runtime";
import { vaultPath, dbPath } from "../env";
import { VaultStore } from "../vault/store";
import type { QuantitySyncConfig } from "./definitions";
import { updateQuantitySync, type SyncRow } from "./sync";

export async function loadQuantitySource(config: QuantitySyncConfig): Promise<SyncRow[]> {
  return (await bbdcService().quantitySnapshot()).map(r => ({ date: r.date, value: r.learned, reviewed: r.reviewed }));
}

export async function quantitySyncTick() {
  const store = new VaultStore(vaultPath());
  try { await updateQuantitySync(store, "bbdc", loadQuantitySource, dbPath()); }
  catch { /* Failure is persisted beside the binding; never replace data with zero. */ }
}

export function startQuantitySyncScheduler() {
  const shared = globalThis as typeof globalThis & { workasisQuantitySyncTimer?: ReturnType<typeof setInterval> };
  if (shared.workasisQuantitySyncTimer) return;
  const tick = () => { void quantitySyncTick().catch(() => {}); };
  shared.workasisQuantitySyncTimer = setInterval(tick, 30 * 60_000);
  shared.workasisQuantitySyncTimer.unref();
  tick();
}
