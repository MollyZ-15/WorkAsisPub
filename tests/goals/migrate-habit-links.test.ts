import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, readGoal } from "@/lib/goals/goals";
import { migrateHabitLinks } from "@/lib/goals/migrate-habit-links";

let root: string;
let store: VaultStore;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "migrate-links-"));
  store = new VaultStore(root);
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: "q_words001", name: "Words", unit: "words" }] }));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const habitsJson = (habits: unknown[]) =>
  store.updateText("Personal/habits.json", () => JSON.stringify({ habits }, null, 2) + "\n");

const rawHabits = async () =>
  (JSON.parse(await store.readFile("Personal/habits.json")) as { habits: Array<Record<string, unknown>> }).habits;

describe("migrateHabitLinks", () => {
  it("rejects missing, malformed and duplicate habit IDs before writing", async () => {
    const rel = await createGoal(store, { year: 2026, title: "Read", status: "active", metric: { source: "manual" } });
    const before = await store.readFile(rel);
    for (const habits of [
      [{ name: "read", goal: "Read" }],
      [{ id: "read", name: "read", goal: "Read" }],
      [{ id: "h_readbook", name: "read", goal: "Read" }, { id: "h_readbook", name: "other" }],
    ]) {
      await habitsJson(habits);
      const habitsBefore = await store.readFile("Personal/habits.json");
      await expect(migrateHabitLinks(store, { dryRun: false })).rejects.toThrow(/habit/i);
      expect(await store.readFile(rel)).toBe(before);
      expect(await store.readFile("Personal/habits.json")).toBe(habitsBefore);
    }
  });

  it("三分支:一致只删字段 / 主指标不同迁为贡献来源 / 重名 title-only 报 ambiguous 不动", async () => {
    await createGoal(store, { year: 2026, title: "画画", status: "active", metric: { source: "habit:h_drawing1", target: 10 } });
    await createGoal(store, { year: 2026, title: "读书", status: "active", metric: { source: "quantity:q_words001", target: 100 } });
    await createGoal(store, { year: 2025, title: "冥想", status: "active", metric: { source: "habit:h_meditate", target: 100 } });
    await createGoal(store, { year: 2026, title: "冥想", status: "active", metric: { source: "manual" } });
    await habitsJson([
      { id: "h_drawing1", name: "画画", goal: "Personal/Goals/2026/画画" },
      { id: "h_readbook", name: "阅读", goal: "[[Personal/Goals/2026/读书.md]]" },
      { id: "h_meditate", name: "冥想", goal: "冥想" },
      { id: "h_other001", name: "无关联" },
    ]);

    const report = await migrateHabitLinks(store, { dryRun: false });

    expect(report.alreadyConsistent).toEqual(["画画"]);
    expect(report.moved).toEqual([
      { habit: "阅读", goal: "Personal/Goals/2026/读书", as: "contribution" },
    ]);
    expect(report.ambiguous).toEqual([
      {
        habit: "冥想",
        link: "冥想",
        candidates: ["Personal/Goals/2025/冥想", "Personal/Goals/2026/冥想"],
      },
    ]);

    // 一致:目标 frontmatter 不动,habits.json 只删 goal 键
    const drawing = await readGoal(store, "Personal/Goals/2026/画画.md");
    expect(drawing?.sources).toBeUndefined();
    // 贡献来源:目标 sources 追加
    const reading = await readGoal(store, "Personal/Goals/2026/读书.md");
    expect(reading?.sources).toEqual(["habit:h_readbook"]);

    const habits = await rawHabits();
    expect(habits.find((h) => h.name === "画画")?.goal).toBeUndefined();
    expect(habits.find((h) => h.name === "阅读")?.goal).toBeUndefined();
    // ambiguous 不动:goal 键保留供人工指认
    expect(habits.find((h) => h.name === "冥想")?.goal).toBe("冥想");
  });

  it("已在贡献来源里的 habit 视为一致,不重复追加", async () => {
    await createGoal(store, {
      year: 2026, title: "读书", status: "active",
      metric: { source: "quantity:q_words001", target: 100 },
      sources: ["habit:h_readbook"],
    });
    await habitsJson([{ id: "h_readbook", name: "阅读", goal: "Personal/Goals/2026/读书" }]);

    const report = await migrateHabitLinks(store, { dryRun: false });
    expect(report.alreadyConsistent).toEqual(["阅读"]);
    expect(report.moved).toEqual([]);
    expect((await readGoal(store, "Personal/Goals/2026/读书.md"))?.sources).toEqual(["habit:h_readbook"]);
    expect((await rawHabits())[0].goal).toBeUndefined();
  });

  it("链接指向不存在的目标 → ambiguous(candidates 空),不写", async () => {
    await habitsJson([{ id: "h_running1", name: "跑步", goal: "Personal/Goals/2026/不存在" }]);
    const report = await migrateHabitLinks(store, { dryRun: false });
    expect(report.ambiguous).toEqual([
      { habit: "跑步", link: "Personal/Goals/2026/不存在", candidates: [] },
    ]);
    expect((await rawHabits())[0].goal).toBe("Personal/Goals/2026/不存在");
  });

  it("dry-run 只出报告不落盘", async () => {
    await createGoal(store, { year: 2026, title: "读书", status: "active", metric: { source: "quantity:q_words001" } });
    await habitsJson([{ id: "h_readbook", name: "阅读", goal: "Personal/Goals/2026/读书" }]);
    const beforeGoals = await store.readFile("Personal/Goals/2026/读书.md");
    const beforeHabits = await store.readFile("Personal/habits.json");

    const report = await migrateHabitLinks(store, { dryRun: true });
    expect(report.moved).toHaveLength(1);
    expect(await store.readFile("Personal/Goals/2026/读书.md")).toBe(beforeGoals);
    expect(await store.readFile("Personal/habits.json")).toBe(beforeHabits);
  });

  it("幂等:第二遍报告为空,文件无变化", async () => {
    await createGoal(store, { year: 2026, title: "读书", status: "active", metric: { source: "quantity:q_words001" } });
    await habitsJson([{ id: "h_readbook", name: "阅读", goal: "Personal/Goals/2026/读书" }]);
    await migrateHabitLinks(store, { dryRun: false });
    const goalAfter = await store.readFile("Personal/Goals/2026/读书.md");
    const habitsAfter = await store.readFile("Personal/habits.json");

    const second = await migrateHabitLinks(store, { dryRun: false });
    expect(second).toEqual({ moved: [], ambiguous: [], alreadyConsistent: [] });
    expect(await store.readFile("Personal/Goals/2026/读书.md")).toBe(goalAfter);
    expect(await store.readFile("Personal/habits.json")).toBe(habitsAfter);
  });
});
