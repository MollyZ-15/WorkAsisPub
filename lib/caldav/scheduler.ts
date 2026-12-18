import { caldavService } from "./runtime";

export async function caldavSchedulerTick() {
  await caldavService().sync();
}

export function startCaldavScheduler() {
  const shared = globalThis as typeof globalThis & { workasisCaldavTimer?: ReturnType<typeof setInterval> };
  if (shared.workasisCaldavTimer) return;
  const tick = () => {
    void caldavSchedulerTick().catch(() => {
      /* 共享锁/配置不可用:下一轮轮询再试。 */
    });
  };
  shared.workasisCaldavTimer = setInterval(tick, 60_000);
  shared.workasisCaldavTimer.unref();
  tick();
}
