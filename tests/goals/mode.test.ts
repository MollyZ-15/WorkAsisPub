import { beforeEach, afterEach, it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultStore } from "@/lib/vault/store";
import {
  createGoal,
  upsertGoal,
  readGoal,
  goalRel,
} from "@/lib/goals/goals";
import { goalDetail } from "@/lib/goals/detail";
import { parseFrontmatter } from "@/lib/vault/frontmatter";

let root: string;
let store: VaultStore;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "goal-mode-"));
  store = new VaultStore(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const base = {
  year: 2026,
  title: "画画",
  status: "active" as const,
  metric: { source: "habit:画画", target: 10 },
};

it("parses and round-trips the direction mode; metric stays the unwritten default", async () => {
  await createGoal(store, { ...base, mode: "direction" });
  const rel = goalRel(2026, "画画");
  expect((await readGoal(store, rel))?.mode).toBe("direction");
  expect(parseFrontmatter(await store.readFile(rel)).data.mode).toBe(
    "direction",
  );

  await upsertGoal(store, { ...base, title: "跑步" });
  const rel2 = goalRel(2026, "跑步");
  expect((await readGoal(store, rel2))?.mode).toBeUndefined();
  expect(
    parseFrontmatter(await store.readFile(rel2)).data.mode,
  ).toBeUndefined();
});

it("switching metric → direction preserves target and quota overrides; switching back clears the flag", async () => {
  await createGoal(store, base);
  const rel = goalRel(2026, "画画");
  await store.updateFrontmatter(rel, (d) => {
    d.quota_overrides = { "2026-09": 5 };
  });

  await upsertGoal(store, { ...base, mode: "direction" });
  const direction = parseFrontmatter(await store.readFile(rel)).data;
  expect(direction.mode).toBe("direction");
  expect(direction.metric).toEqual({ source: "habit:画画", target: 10 });
  expect(direction.quota_overrides).toEqual({ "2026-09": 5 });

  await upsertGoal(store, { ...base, mode: "metric" });
  const metric = parseFrontmatter(await store.readFile(rel)).data;
  expect(metric.mode).toBeUndefined();
  expect(metric.metric).toEqual({ source: "habit:画画", target: 10 });
  expect(metric.quota_overrides).toEqual({ "2026-09": 5 });
});

it("does not show a monthly grid for direction goals", async () => {
  await createGoal(store, { ...base, mode: "direction" });
  const goal = (await readGoal(store, goalRel(2026, "画画")))!;
  expect(goal.taskbookPolicy).toBe("v1");
  expect((await goalDetail(store, join(root, "unused.db"), goal, "2026-09-11")).monthly).toEqual([]);
});
