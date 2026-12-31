import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import {
  goalRel,
  goalPeriod,
  listGoals,
  parseGoal,
  readGoal,
  upsertGoal,
  createGoal,
  updateGoalStatus,
  deleteGoal,
} from "@/lib/goals/goals";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { TaskbookDataError } from "@/lib/taskbook/types";
import { upsertHabitDef } from "@/lib/habits/definitions";

let dir: string;
let store: VaultStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-goals-"));
  store = new VaultStore(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const BASE = {
  year: 2026,
  title: "绘画10次",
  status: "active" as const,
};

describe("目标读写层", () => {
  it("derives linked targets from the latest habit frequency and goal period without rewriting history", async () => {
    const habit = await upsertHabitDef(store, { name: "Read", freq: 3 });
    const input = { ...BASE, start: "2026-09-01", end: "2026-09-10", metric: { source: `habit:${habit.id}`, target: 99 } };
    const rel = await upsertGoal(store, input);
    expect((await readGoal(store, rel))?.metric?.target).toBe(5);
    expect(parseFrontmatter(await store.readFile(rel)).data.metric).toEqual({ source: `habit:${habit.id}`, target: 5 });
    const raw = await store.readFile(rel);
    await upsertHabitDef(store, { id: habit.id, name: "Read", freq: "daily" });
    expect((await listGoals(store)).goals[0].metric?.target).toBe(10);
    expect(await store.readFile(rel)).toBe(raw);
    await upsertGoal(store, { ...input, end: "2026-09-14" });
    expect((await readGoal(store, rel))?.metric?.target).toBe(14);
    await upsertGoal(store, { ...input, mode: "direction" });
    expect((await readGoal(store, rel))?.metric?.target).toBe(99);
  });
  it("saves a fixed schedule with no due dates and ignores obsolete overrides", async () => {
    const habit = await upsertHabitDef(store, { name: "Monday", weekdays: [0] });
    const input = { ...BASE, start: "2026-09-01", end: "2026-09-01", metric: { source: `habit:${habit.id}`, target: 0 } };
    const rel = await createGoal(store, input);
    expect((await readGoal(store, rel))?.metric?.target).toBe(0);
    await store.updateFrontmatter(rel, data => { data.quota_overrides = { "2026-09": 50 }; });
    await upsertGoal(store, { ...input, end: "2026-09-10", metric: { ...input.metric, target: 100 } }, { mustExist: true });
    expect((await readGoal(store, rel))?.metric?.target).toBe(1);
  });
  it("lifecycle updates preserve every other metadata field and body", async () => {
    const rel = goalRel(BASE.year, BASE.title);
    const raw = "---\nstatus: done\nicon: book\ncategory: health\npriority: 3\nreward: rest\nstart: 2026-01-01\nend: 2026-12-31\nmetric:\n  source: habit:read\n  target: 10\nprogress: 42\nquota_overrides:\n  2026-09: 8\ncustom:\n  nested: [a, b]\n---\n\n# Motivation\r\nKeep [[links]] and whitespace.  \n";
    await store.updateText(rel, () => raw);
    const original = parseFrontmatter(raw);
    for (const status of ["archived", "archived", "active"] as const) {
      expect(await updateGoalStatus(store, BASE.year, BASE.title, status)).toBe(true);
      expect(parseFrontmatter(await store.readFile(rel))).toEqual({
        data: { ...original.data, status, achievement_goal_id: expect.stringMatching(/^g_/) }, body: original.body,
      });
    }
  });

  it("does not resurrect a deleted goal and does not touch linked data", async () => {
    const rel = await upsertGoal(store, { ...BASE, metric: { source: "habit:read", target: 10 } });
    const linked = ["Personal/habits.json", "Daily/2026/09/2026-09-09.md"];
    for (const file of linked) await store.updateText(file, () => "linked history");
    const remove = deleteGoal(store, BASE.year, BASE.title);
    const update = updateGoalStatus(store, BASE.year, BASE.title, "active");
    expect(await remove).toBe(true);
    expect(await update).toBe(false);
    expect(await deleteGoal(store, BASE.year, BASE.title)).toBe(false);
    expect(await store.readBinary(rel)).toBeNull();
    for (const file of linked) expect(await store.readFile(file)).toBe("linked history");
  });

  it("rejects destructive identifier normalization and invalid years", async () => {
    for (const title of ["", " ", " name", "name ", ".", "..", "a/b", "a\\b", "a\0b"]) {
      await expect(deleteGoal(store, 2026, title)).rejects.toThrow();
      await expect(updateGoalStatus(store, 2026, title, "archived")).rejects.toThrow();
    }
    for (const year of [NaN, Infinity, 0, 999, 10000, 2026.5]) {
      await expect(deleteGoal(store, year, "name")).rejects.toThrow();
      await expect(updateGoalStatus(store, year, "name", "active")).rejects.toThrow();
    }
  });

  it("upsertGoal 创建文件：frontmatter 字段齐全", async () => {
    const rel = await upsertGoal(store, {
      ...BASE,
      icon: "palette",
      category: "自我提升",
      priority: 2,
      reward: "1k 奖励金",
      metric: { source: "habit:画画", target: 10 },
    });
    expect(rel).toBe("Personal/Goals/2026/绘画10次.md");

    const goal = await readGoal(store, rel);
    expect(goal).not.toBeNull();
    expect(goal!.title).toBe("绘画10次");
    expect(goal!.year).toBe(2026);
    expect(goal!.icon).toBe("palette");
    expect(goal!.category).toBe("自我提升");
    expect(goal!.priority).toBe(2);
    expect(goal!.reward).toBe("1k 奖励金");
    expect(goal!.status).toBe("active");
    expect(goal!.metric).toEqual({ source: "habit:画画", target: 10 });
  });

  it("round-trip：更新只动应用字段，正文手写内容与未知 frontmatter 键不丢", async () => {
    const rel = goalRel(2026, "阅读10本书");
    await mkdir(path.join(dir, "Personal/Goals/2026"), { recursive: true });
    const original = `---
icon: book
category: 自我提升
status: active
metric:
  source: library
  target: 10
手写观测键: 别动我
---

## 为什么要读

手写的目标动机，**加粗**与 [[链接]] 都要原样保留。

- 随手记的一行
`;
    await writeFile(path.join(dir, rel), original, "utf8");

    // 应用更新：改状态、加奖励、设 manual 进度
    await upsertGoal(store, {
      year: 2026,
      title: "阅读10本书",
      icon: "book",
      category: "自我提升",
      status: "done",
      reward: "一台新相机",
      metric: { source: "manual" },
      progress: 40,
    });

    const raw = await store.readFile(rel);
    // 正文逐字节保留
    const bodyStart = raw.indexOf("## 为什么要读");
    expect(bodyStart).toBeGreaterThan(-1);
    expect(raw.slice(bodyStart)).toBe(
      original.slice(original.indexOf("## 为什么要读"))
    );
    // 未知 frontmatter 键保留
    expect(raw).toContain("别动我");
    // 应用字段已更新
    const goal = parseGoal(rel, raw);
    expect(goal.status).toBe("done");
    expect(goal.reward).toBe("一台新相机");
    expect(goal.metric).toEqual({ source: "manual" });
    expect(goal.progress).toBe(40);
  });

  it("upsertGoal 二次更新：未提供的字段从 frontmatter 移除而非残留", async () => {
    await upsertGoal(store, { ...BASE, reward: "奖励金", priority: 3 });
    await upsertGoal(store, BASE);
    const goal = await readGoal(store, goalRel(2026, "绘画10次"));
    expect(goal!.reward).toBeUndefined();
    expect(goal!.priority).toBeUndefined();
  });

  it("非 manual 来源不持久化 progress 字段", async () => {
    await upsertGoal(store, {
      ...BASE,
      metric: { source: "habit:画画", target: 10 },
      progress: 55,
    });
    const raw = await store.readFile(goalRel(2026, "绘画10次"));
    expect(raw).not.toContain("progress");
  });

  it("goalPeriod：缺省为 year 全年，自定义 start/end 优先", async () => {
    expect(goalPeriod({ year: 2026 })).toEqual({
      start: "2026-01-01",
      end: "2026-12-31",
    });
    expect(
      goalPeriod({ year: 2026, start: "2026-09-18", end: "2026-10-20" })
    ).toEqual({ start: "2026-09-18", end: "2026-10-20" });
  });

  it("listGoals 跨年份目录聚合，损坏文件进 parseErrors 不阻塞", async () => {
    await upsertGoal(store, BASE);
    await upsertGoal(store, { year: 2025, title: "去年目标", status: "done" });
    await mkdir(path.join(dir, "Personal/Goals/2026"), { recursive: true });
    await writeFile(
      path.join(dir, "Personal/Goals/2026/坏文件.md"),
      "---\n: 非法 yaml: [{\n---\n",
      "utf8"
    );

    const { goals, parseErrors } = await listGoals(store);
    expect(goals.map((g) => g.title).sort()).toEqual(["去年目标", "绘画10次"]);
    expect(parseErrors).toHaveLength(1);
    expect(parseErrors[0].rel).toContain("坏文件.md");
  });

  it("goalRel 拒绝空名与路径分隔符", () => {
    expect(() => goalRel(2026, "  ")).toThrow();
    expect(goalRel(2026, "a/b")).toBe("Personal/Goals/2026/ab.md");
  });

  it.each(["event:visit", "quantity:new", "A|B", "CON", "NUL.txt"])("portable goal title %s survives read and write", async (title) => {
    const input = { ...BASE, title };
    const rel = await createGoal(store, input);
    expect(rel).toBe(goalRel(input.year, title));
    const basename = path.posix.basename(rel);
    expect(basename).not.toMatch(/[:*?"<>|]/);
    expect(basename).not.toMatch(/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i);
    expect(await readGoal(store, rel)).toMatchObject({ title });
    await upsertGoal(store, { ...input, status: "archived" });
    expect(await readGoal(store, rel)).toMatchObject({ title, status: "archived" });
    await expect(createGoal(store, input)).rejects.toThrow(/already exists/i);
    expect((await listGoals(store)).goals).toHaveLength(1);
  });
  it("keeps separate identities for titles that sanitize to the same spelling", async () => {
    const a = await createGoal(store, { ...BASE, title: "a:b" });
    const b = await createGoal(store, { ...BASE, title: "a?b" });
    expect(a).not.toBe(b);
    expect((await listGoals(store)).goals.map(g => g.title).sort()).toEqual(["a:b", "a?b"]);
  });

  describe("sources 贡献来源", () => {
    it("parseGoal 读取合法 sources 列表", () => {
      const rel = goalRel(2026, "旅行");
      const raw = "---\nstatus: active\nsources:\n  - habit:h_meditate\n  - event:travel\n---\n\n";
      expect(parseGoal(rel, raw).sources).toEqual(["habit:h_meditate", "event:travel"]);
    });

    it("parseGoal 容错：sources 非数组或含非法项一律视为没有", () => {
      const rel = goalRel(2026, "旅行");
      for (const raw of [
        "---\nstatus: active\nsources: habit:冥想\n---\n",
        "---\nstatus: active\nsources:\n  - habit:冥想\n  - plans\n---\n",
        "---\nstatus: active\nsources:\n  - 42\n---\n",
        "---\nstatus: active\nsources: []\n---\n",
      ]) {
        expect(parseGoal(rel, raw).sources).toBeUndefined();
      }
    });

    it("upsertGoal 写入、更新、删除 sources", async () => {
      const rel = await upsertGoal(store, {
        ...BASE,
        sources: ["habit:h_meditate", "event:travel"],
      });
      expect((await readGoal(store, rel))!.sources).toEqual(["habit:h_meditate", "event:travel"]);

      await upsertGoal(store, { ...BASE, sources: ["quantity:q_distance"] });
      expect((await readGoal(store, rel))!.sources).toEqual(["quantity:q_distance"]);

      await upsertGoal(store, BASE);
      const goal = await readGoal(store, rel);
      expect(goal!.sources).toBeUndefined();
      expect(await store.readFile(rel)).not.toContain("sources");
    });

    it("upsertGoal 接受多项同类型字符串作为一项", async () => {
      const rel = await upsertGoal(store, {
        ...BASE,
        sources: ["quantity:q_saving01 + quantity:q_saving02"],
      });
      expect((await readGoal(store, rel))!.sources).toEqual(["quantity:q_saving01 + quantity:q_saving02"]);
    });

    it("upsertGoal 逐项校验：单项非法即抛 TaskbookDataError", async () => {
      const invalid: unknown[][] = [
        ["plans"],
        ["library"],
        ["manual"],
        ["fire:新增投入"],
        ["habit:"],
        ["habit:a + quantity:b"],
        ["habit:a", 42],
        [""],
      ];
      for (const sources of invalid) {
        await expect(
          upsertGoal(store, { ...BASE, sources: sources as string[] })
        ).rejects.toThrow(TaskbookDataError);
      }
    });
  });
});
