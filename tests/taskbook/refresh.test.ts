import { expect, it, vi } from "vitest";
import type { State } from "swr";
import { initCache, SWRGlobalState } from "swr/_internal";
import { refreshTaskbook } from "@/lib/hooks/refreshTaskbook";

it("finishes manual revalidation without waiting for AI generation", async () => {
  const cache = new Map<string, State & { _k: string }>();
  const [, mutate] = initCache(cache)!;
  const [revalidators] = SWRGlobalState.get(cache)!;
  let finishManual!: () => void, finishAi!: () => void;
  const manual = new Promise<void>((r) => {
    finishManual = r;
  });
  const ai = new Promise<void>((r) => {
    finishAi = r;
  });
  for (const [key, pending] of [
    ["/api/taskbook", manual],
    ["/api/encouragement", ai],
  ] as const) {
    cache.set(key, { _k: key, data: "existing" });
    revalidators[key] = [
      vi.fn().mockImplementation(async () => {
        await pending;
        return true;
      }),
    ];
  }
  try {
    const pending = refreshTaskbook(mutate, vi.fn());
    finishManual();
    const completed = await Promise.race([
      pending.then(() => true),
      new Promise((r) => setTimeout(() => r(false), 150)),
    ]);
    expect(completed).toBe(true);
    expect(revalidators["/api/encouragement"][0]).toHaveBeenCalledOnce();
  } finally {
    finishManual();
    finishAi();
    await ai;
    SWRGlobalState.delete(cache);
  }
});

it("keeps dashboard card data visible while related queries revalidate", async () => {
  const keys = [
    "/api/habits?date=2026-09-11",
    "/api/taskbook",
    "/api/achievements?preview=true",
  ];
  const previous = { items: ["existing item"] };
  const updated = { items: ["updated item"] };
  const cache = new Map<string, State & { _k: string }>();
  const [, mutate] = initCache(cache)!;
  const [revalidators] = SWRGlobalState.get(cache)!;
  let finish!: () => void;
  const response = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const requested: string[] = [];
  for (const key of keys) {
    cache.set(key, { _k: key, data: previous });
    revalidators[key] = [
      vi.fn().mockImplementation(async () => {
        requested.push(key);
        await response;
        cache.set(key, { _k: key, data: updated });
        return true;
      }),
    ];
  }
  const refresh = vi.fn();
  try {
    const pending = refreshTaskbook(mutate, refresh);
    expect(requested).toEqual(keys);
    for (const key of keys) expect(cache.get(key)?.data, key).toBe(previous);
    finish();
    await pending;
    await response;
    for (const key of keys) expect(cache.get(key)?.data, key).toBe(updated);
    expect(refresh).toHaveBeenCalledOnce();
  } finally {
    finish();
    SWRGlobalState.delete(cache);
  }
});
