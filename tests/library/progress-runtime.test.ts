import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { VaultStore } from "@/lib/vault/store";
import { FactConflictError } from "@/lib/vault/records";
import { reconcileLibraryProgress } from "@/lib/library/progress";
import { notifyLibraryProgress, libraryProgressTick, startLibraryProgressScheduler } from "@/lib/library/progress-runtime";
vi.mock("@/lib/library/progress", () => ({ reconcileLibraryProgress: vi.fn() }));
vi.mock("@/lib/env", () => ({ vaultPath: () => "/tmp/library-runtime-test", tryAppDbPath: () => null }));
afterEach(() => vi.resetAllMocks());
it("runs without credentials", async () => {
  await libraryProgressTick();
  expect(vi.mocked(reconcileLibraryProgress).mock.calls[0][0].rootPath).toBe(path.resolve("/tmp/library-runtime-test"));
});
it("does not report a saved book as failed when reconciliation fails", async () => {
  vi.mocked(reconcileLibraryProgress).mockRejectedValue(new Error("source changed"));
  await expect(notifyLibraryProgress(new VaultStore("/tmp/library-runtime-test"))).resolves.toBeUndefined();
});
it("retries transient source-changed conflicts with backoff", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(reconcileLibraryProgress)
      .mockRejectedValueOnce(new FactConflictError("Source changed before publication"))
      .mockResolvedValueOnce(undefined as never);
    const run = notifyLibraryProgress(new VaultStore("/tmp/library-runtime-test"));
    await vi.advanceTimersByTimeAsync(5_000);
    await run;
    expect(reconcileLibraryProgress).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});
it("gives up after three attempts when the source keeps changing", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(reconcileLibraryProgress).mockRejectedValue(new FactConflictError("Source changed before publication"));
    const run = notifyLibraryProgress(new VaultStore("/tmp/library-runtime-test"));
    await vi.advanceTimersByTimeAsync(20_000);
    await run;
    expect(reconcileLibraryProgress).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});
it("does not retry non-transient errors", async () => {
  vi.mocked(reconcileLibraryProgress).mockRejectedValue(new FactConflictError("Managed Library ownership unavailable; records retained"));
  await notifyLibraryProgress(new VaultStore("/tmp/library-runtime-test"));
  expect(reconcileLibraryProgress).toHaveBeenCalledTimes(1);
});
it("starts one credential-independent timer with an immediate tick", async () => {
  vi.useFakeTimers();
  const shared = globalThis as typeof globalThis & { workasisLibraryProgressTimer?: ReturnType<typeof setInterval> };
  try {
    startLibraryProgressScheduler(); startLibraryProgressScheduler();
    await vi.advanceTimersByTimeAsync(0);
    expect(reconcileLibraryProgress).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(reconcileLibraryProgress).toHaveBeenCalledTimes(2);
  } finally { clearInterval(shared.workasisLibraryProgressTimer); delete shared.workasisLibraryProgressTimer; vi.useRealTimers(); }
});
