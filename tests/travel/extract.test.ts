import { expect, it, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { extractTravel } from "@/lib/travel/extract";
import { mutateTravel, readTravel, visibleTravel } from "@/lib/travel/store";
import type { AgentGateway } from "@/lib/agent/gateway";
let dir: string, store: VaultStore;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "travel-ai-"));
  store = new VaultStore(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));
const event = {
  id: "trip",
  title: "我去了浙江",
  start: "2026-08-01",
  type: "旅行",
};
async function save(title = event.title) {
  await store.updateFrontmatter(dailyRel("2026-08-01"), (d) => {
    d.events = [{ ...event, title }];
  });
}
function ai(after?: () => Promise<void>): AgentGateway {
  return {
    registerTools() {},
    async *chat() {
      if (after) await after();
      yield JSON.stringify([
        {
          regionId: "CHN-1820",
          evidence: "我去了浙江",
          actual: true,
          self: true,
          date: "2026-08-01",
        },
      ]);
    },
  };
}
function aiRegion(region: Record<string, unknown>): AgentGateway {
  return {
    registerTools() {},
    async *chat() {
      yield JSON.stringify([
        {
          evidence: "我去了伊斯坦布尔",
          actual: true,
          self: true,
          date: "2026-08-01",
          ...region,
        },
      ]);
    },
  };
}
it("译名对不上就不落候选:相近建议只给人挑,不喂给 AI", async () => {
  await save("我去了伊斯坦布尔");
  await extractTravel(
    store,
    "2026-08-01",
    "trip",
    aiRegion({ region: "伊斯坦布尔", country: "土耳其" }),
  );
  // 严格层 0 命中(建议层才有 TUR-2265),fail-closed 必须挡住
  expect((await visibleTravel(store)).candidates).toHaveLength(0);
});
it("AI 给的写法能严格命中时照常落候选", async () => {
  await save("我去了伊斯坦布尔");
  await extractTravel(
    store,
    "2026-08-01",
    "trip",
    aiRegion({ region: "Istanbul", country: "Turkey" }),
  );
  expect((await visibleTravel(store)).candidates[0].regionId).toBe("TUR-2265");
});
it("publishes evidence then confirms once across retries, preserving visits after source deletion", async () => {
  await save();
  await extractTravel(store, "2026-08-01", "trip", ai());
  const c = (await visibleTravel(store)).candidates[0];
  expect(c).toMatchObject({ evidence: "我去了浙江", date: "2026-08-01" });
  await mutateTravel(store, { action: "confirm", operationId: "a", id: c.id });
  await mutateTravel(store, { action: "confirm", operationId: "b", id: c.id });
  await store.deleteFile(dailyRel("2026-08-01"));
  expect((await visibleTravel(store)).visits).toHaveLength(1);
});
it("suppresses stale extraction and stale confirmation, and never repeats ignored region candidates after edits", async () => {
  await save();
  await extractTravel(
    store,
    "2026-08-01",
    "trip",
    ai(() => save("想去浙江")),
  );
  expect((await visibleTravel(store)).candidates).toHaveLength(0);
  await save();
  await extractTravel(store, "2026-08-01", "trip", ai());
  const c = (await readTravel(store)).candidates[0];
  await save("计划去浙江");
  await expect(
    mutateTravel(store, { action: "confirm", operationId: "a", id: c.id }),
  ).rejects.toThrow(/Source/);
  await mutateTravel(store, { action: "ignore", operationId: "b", id: c.id });
  await save();
  await extractTravel(store, "2026-08-01", "trip", ai());
  expect((await visibleTravel(store)).candidates).toHaveLength(0);
});
