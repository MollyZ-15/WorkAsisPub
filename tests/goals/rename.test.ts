import { beforeEach, afterEach, it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultStore } from "@/lib/vault/store";
import {
  createGoal,
  readGoal,
  goalRel,
  renameGoal,
  updateGoalCategory,
} from "@/lib/goals/goals";
import { TaskbookConflictError } from "@/lib/taskbook/types";
import { parseFrontmatter } from "@/lib/vault/frontmatter";

let root: string;
let store: VaultStore;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "goal-rename-"));
  store = new VaultStore(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const base = {
  year: 2026,
  title: "画画",
  status: "active" as const,
  metric: { source: "habit:h_drawing1", target: 10 },
};

async function seedReferences(oldRel: string, goalId: string) {
  await store.updateText(
    "Personal/taskbook.json",
    () =>
      JSON.stringify(
        {
          version: 1,
          plans: [
            {
              id: "p1",
              title: "画一幅水彩",
              notes: "",
              parentId: null,
              state: "todo",
              schedule: { precision: "none" },
              goal: { rel: oldRel, id: goalId },
            },
          ],
          order: { categories: [], goals: { 兴趣: { mode: "custom", rels: [oldRel] } } },
          receipts: {},
        },
        null,
        2,
      ) + "\n",
  );
  await store.updateText(
    "Personal/Library/某本书.md",
    () => "---\ntitle: 某本书\ngoal: 画画\n---\n",
  );
}

it("renames only the title, preserving file identity, metadata, body and references", async () => {
  await createGoal(store, base);
  const oldRel = goalRel(2026, "画画");
  const newRel = goalRel(2026, "绘画");
  await store.updateFrontmatter(oldRel, data => { data.custom = "keep"; });
  await store.updateText(oldRel, raw => raw + "Handwritten notes\n");
  const before = parseFrontmatter(await store.readFile(oldRel));
  const goalId = (await readGoal(store, oldRel))!.taskbookGoalId!;
  await seedReferences(oldRel, goalId);
  const taskbookBefore = await store.readFile("Personal/taskbook.json");
  const libraryBefore = await store.readFile("Personal/Library/某本书.md");

  await renameGoal(store, 2026, "画画", "绘画");

  expect(await store.readTextIfExists(newRel)).toBeNull();
  expect(parseFrontmatter(await store.readFile(oldRel))).toEqual({
    ...before, data: { ...before.data, title: "绘画" },
  });
  expect(await readGoal(store, oldRel)).toMatchObject({ title: "绘画", rel: oldRel, taskbookGoalId: goalId });

  const taskbook = JSON.parse(await store.readFile("Personal/taskbook.json"));
  expect(taskbook.plans[0].goal.rel).toBe(oldRel);
  expect(taskbook.plans[0].goal.id).toBe(goalId);
  expect(taskbook.order.goals["兴趣"].rels).toEqual([oldRel]);
  expect(await store.readFile("Personal/taskbook.json")).toBe(taskbookBefore);
  expect(await store.readFile("Personal/Library/某本书.md")).toBe(libraryBefore);

  expect(
    parseFrontmatter(await store.readFile("Personal/Library/某本书.md")).data
      .goal,
  ).toBe("画画");
});

it("rejects duplicate and stale titles, and resolves subsequent renames by the current title", async () => {
  await createGoal(store, base);
  await createGoal(store, { ...base, title: "跑步" });
  await expect(renameGoal(store, 2026, "画画", "跑步")).rejects.toThrow(
    TaskbookConflictError,
  );
  await renameGoal(store, 2026, "画画", "绘画");
  await expect(renameGoal(store, 2026, "画画", "绘画")).rejects.toThrow(TaskbookConflictError);
  await renameGoal(store, 2026, "绘画", "水彩");
  expect((await readGoal(store, goalRel(2026, "画画")))?.title).toBe("水彩");
  // 两边都不存在 → 报错
  await expect(renameGoal(store, 2026, "不存在", "新名")).rejects.toThrow(
    TaskbookConflictError,
  );
});

it("updates and clears goal category", async () => {
  await createGoal(store, { ...base, category: "兴趣" });
  const rel = goalRel(2026, "画画");
  expect(await updateGoalCategory(store, 2026, "画画", "成长")).toBe(true);
  expect(parseFrontmatter(await store.readFile(rel)).data.category).toBe(
    "成长",
  );
  expect(await updateGoalCategory(store, 2026, "画画", "")).toBe(true);
  expect(
    parseFrontmatter(await store.readFile(rel)).data.category,
  ).toBeUndefined();
  expect(await updateGoalCategory(store, 2026, "不存在", "x")).toBe(false);
});
