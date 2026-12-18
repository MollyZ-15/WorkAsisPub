import { bbdcService } from "./runtime";

export async function bbdcSchedulerTick() { await bbdcService().sync(); }
export function startBbdcScheduler() {
  const shared = globalThis as typeof globalThis & { workasisBbdcTimer?: ReturnType<typeof setInterval> };
  if (shared.workasisBbdcTimer) return;
  const tick = () => { void bbdcSchedulerTick().catch(() => { /* Shared lock/config unavailable: retry next poll. */ }); };
  shared.workasisBbdcTimer = setInterval(tick, 60_000);
  shared.workasisBbdcTimer.unref();
  tick();
}
