import { vaultPath } from "../env";
import { FactConflictError } from "../vault/records";
import { VaultStore } from "../vault/store";
import { reconcileLibraryProgress } from "./progress";

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });

export async function notifyLibraryProgress(store: VaultStore): Promise<void> {
  // 「Source changed」类冲突多是瞬时竞态:其他调度器(微信读书/CalDAV/数量同步)
  // 或 syncthing 投递落在 reconcile 两次指纹读取之间。reconcile 幂等,短暂退避
  // 重试即可吸收;真正持续的错误仍落进 state.error 由设置页呈现。
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await reconcileLibraryProgress(store);
      return;
    } catch (error) {
      const transient = error instanceof FactConflictError && /Source (changed|or goal changed)/.test(error.message);
      if (!transient || attempt === 2) {
        console.error("Library progress reconciliation failed; existing records retained");
        return;
      }
      await sleep(5_000 * (attempt + 1));
    }
  }
}
export async function libraryProgressTick(): Promise<void> {
  await notifyLibraryProgress(new VaultStore(vaultPath()));
}
export function startLibraryProgressScheduler(): void {
  const shared = globalThis as typeof globalThis & { workasisLibraryProgressTimer?: ReturnType<typeof setInterval> };
  if (shared.workasisLibraryProgressTimer) return;
  const tick = () => { void libraryProgressTick().catch(() => {}); };
  shared.workasisLibraryProgressTimer = setInterval(tick, 30 * 60_000);
  shared.workasisLibraryProgressTimer.unref();
  tick();
}
