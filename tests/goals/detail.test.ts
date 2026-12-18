import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { DailyNotes } from "../vault/fact-fixture";
import { rebuildIndex } from "@/lib/stats/habits";
import { upsertGoal } from "@/lib/goals/goals";
import { goalDetail } from "@/lib/goals/detail";
import { readTaskbook, mutateTaskbook } from "@/lib/taskbook/store";
import type { TaskPlan } from "@/lib/taskbook/types";

let dir: string;
let db: string;
let store: VaultStore;

const today = dayjs().format("YYYY-MM-DD");
const year = dayjs().year();

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "goal-detail-"));
  db = path.join(dir, "index.db");
  store = new VaultStore(dir);
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
    { id: "h_exercise", name: "运动" },
  ] }));
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [
    { id: "q_saving01", name: "savings_personal" },
    { id: "q_saving02", name: "savings_shared" },
    { id: "q_weight01", name: "体重" },
  ] }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("goalDetail", () => {
  it("habit 来源:进度/按月网格/贡献记录/时间对比", async () => {
    // 周期:今天前后各 10 天,时间进度恰 50%;target 2,两天都打卡 → 超前
    const start = dayjs(today).subtract(10, "day").format("YYYY-MM-DD");
    const end = dayjs(today).add(10, "day").format("YYYY-MM-DD");
    const yesterday = dayjs(today).subtract(1, "day").format("YYYY-MM-DD");

    await new DailyNotes(store).checkHabit(yesterday, "h_exercise", true, "练背");
    await new DailyNotes(store).checkHabit(today, "h_exercise", true);
    await rebuildIndex(store, db);
    await upsertGoal(store, {
      year,
      title: "运动两次",
      status: "active",
      start,
      end,
      metric: { source: "habit:h_exercise", target: 2 },
    });

    const { readGoal } = await import("@/lib/goals/goals");
    const goal = (await readGoal(store, `Personal/Goals/${year}/运动两次.md`))!;
    const d = await goalDetail(store, db, goal, today);

    expect(d.progress).toMatchObject({ current: 2, target: 21 });
    expect(d.time.label).toBe("落后");
    expect(d.time.elapsed).toBeCloseTo(0.5, 1);

    // 按月网格保留实际打卡数，不分配目标。
    expect(d.monthly.length).toBeGreaterThanOrEqual(1);
    expect(d.monthly.reduce((s, m) => s + m.count, 0)).toBe(2);
    expect(d.monthly[0]).not.toHaveProperty("quota");

    // 贡献记录按来源分块,块内新→旧,含备注
    expect(d.contributions).toHaveLength(1);
    expect(d.contributions[0]).toMatchObject({ source: "habit:h_exercise", kind: "habit" });
    expect(d.contributions[0].items).toEqual([
      { date: today, text: "打卡" },
      { date: yesterday, text: "练背" },
    ]);
  });

  it("library 来源:贡献记录为读完的书,按月网格按 finished 分组", async () => {
    const m1 = `${today.slice(0, 5)}01`;
    const m2 = `${today.slice(0, 5)}02`;
    await store.writeTextUnique(
      "Personal/Library/书A.md",
      `---\ntitle: 书A\nstatus: done\nfinished: ${m1}-15\n---\n`
    );
    await store.writeTextUnique(
      "Personal/Library/书B.md",
      `---\ntitle: 书B\nstatus: done\nfinished: ${m2}-03\n---\n`
    );
    await store.writeTextUnique(
      "Personal/Library/在读.md",
      `---\ntitle: 在读\nstatus: reading\n---\n`
    );
    await upsertGoal(store, {
      year,
      title: "读书",
      status: "active",
      metric: { source: "library", target: 12 },
    });

    const { readGoal } = await import("@/lib/goals/goals");
    const goal = (await readGoal(store, `Personal/Goals/${year}/读书.md`))!;
    const d = await goalDetail(store, db, goal, today);

    expect(d.progress.current).toBe(2);
    const texts = d.contributions.flatMap((b) => b.items.map((c) => c.text));
    expect(texts).toContain("读完《书A》");
    expect(texts).toContain("读完《书B》");
    expect(texts).not.toContain("读完《在读》");
    expect(d.monthly.find((m) => m.month === m1)?.count).toBe(1);
    expect(d.monthly.find((m) => m.month === m2)?.count).toBe(1);
  });

  it("plans 关联条目:taskbook 中关联目标的计划", async () => {
    await upsertGoal(store, {
      year,
      title: "绘画10次",
      status: "active",
      metric: { source: "plans" },
    });
    const { readGoal } = await import("@/lib/goals/goals");
    const goal = (await readGoal(store, `Personal/Goals/${year}/绘画10次.md`))!;
    const linked = { rel: goal.rel };
    const createPlan = async (p: Partial<TaskPlan> & { id: string; title: string }) => {
      const snap = await readTaskbook(store);
      await mutateTaskbook(store, {
        operationId: `op-${p.id}`,
        expectedEtag: snap.etag,
        command: { kind: "create", plan: { goal: null, parentId: null, notes: "", schedule: { precision: "none" }, state: "todo", ...p } },
      }, "2026-09-11T12:00:00Z");
    };
    await createPlan({ id: "t_avatar01", title: "画完头像稿", goal: linked });
    await createPlan({ id: "t_sketch01", title: "速写 3 张", goal: linked, state: "done" });
    await createPlan({ id: "t_daily001", title: "Daily sketch", goal: linked, state: "done" });
    await createPlan({ id: "t_other001", title: "无关计划" });

    const d = await goalDetail(store, db, goal, today);

    expect(d.planItems.map((p) => p.state)).toEqual(["todo", "done", "done"]);
    expect(d.planItems[2].rel).toBe("t_daily001");
    expect(d.planItems[0].content).toContain("画完头像稿");
    // plans 进度:2/3
    expect(d.progress).toMatchObject({ current: 2, target: 3 });
  });
});

describe("贡献区分块与多源月度网格", () => {
  it("quantity contribution stays separate from the owned primary metric and monthly total", async () => {
    const start = dayjs(today).subtract(40, "day").format("YYYY-MM-DD");
    const end = dayjs(today).add(40, "day").format("YYYY-MM-DD");
    const d1 = dayjs(today).subtract(5, "day").format("YYYY-MM-DD");
    const d2 = dayjs(today).subtract(2, "day").format("YYYY-MM-DD");
    await store.updateText(dailyRel(d1), () => `---\nquantities: {q_saving01: 3000}\n---\n`);
    await store.updateText(dailyRel(d2), () => `---\nquantities: {q_saving02: 2000}\n---\n`);
    await rebuildIndex(store, db);
    await upsertGoal(store, {
      year, title: "年攒十万", status: "active", start, end,
      metric: { source: "quantity:q_saving01", target: 100000 },
      sources: ["quantity:q_saving02"],
    });
    const { readGoal } = await import("@/lib/goals/goals");
    const goal = (await readGoal(store, `Personal/Goals/${year}/年攒十万.md`))!;
    const d = await goalDetail(store, db, goal, today);

    expect(d.contributions).toHaveLength(2);
    const personal = d.contributions.find(b => b.source === "quantity:q_saving01");
    const shared = d.contributions.find(b => b.source === "quantity:q_saving02");
    expect(personal).toMatchObject({ kind: "quantity" });
    expect(personal!.items).toEqual([{ date: d1, text: "+3000" }]);
    expect(shared!.items).toEqual([{ date: d2, text: "+2000" }]);
    expect(d.monthly.reduce((sum, month) => sum + month.count, 0)).toBe(3000);

    const v1 = await goalDetail(store, db, { ...goal, taskbookPolicy: "v1" }, today);
    expect(v1.monthly.every(m => m.count !== 0)).toBe(true);
    const direction = await goalDetail(store, db, { ...goal, mode: "direction" }, today);
    expect(direction.monthly).toEqual([]);
  });

  it("event 目标：贡献块含标题与起止，monthly 按 start 月计数", async () => {
    const start = dayjs(today).subtract(40, "day").format("YYYY-MM-DD");
    const end = dayjs(today).add(40, "day").format("YYYY-MM-DD");
    const eStart = dayjs(today).subtract(10, "day").format("YYYY-MM-DD");
    const eEnd = dayjs(today).subtract(6, "day").format("YYYY-MM-DD");
    await store.updateText(dailyRel(eStart), () =>
      `---\nevents:\n  - {id: ev1, type: travel, title: "川西自驾", start: ${eStart}, end: ${eEnd}, people: ["小张"]}\n  - {id: ev2, type: travel, title: "周边", start: ${eStart}}\n---\n`);
    await rebuildIndex(store, db);
    await upsertGoal(store, {
      year, title: "旅行4次", status: "active", start, end,
      metric: { source: "event:travel", target: 4 },
    });
    const { readGoal } = await import("@/lib/goals/goals");
    const goal = (await readGoal(store, `Personal/Goals/${year}/旅行4次.md`))!;
    const d = await goalDetail(store, db, goal, today);

    expect(d.progress).toMatchObject({ current: 2, target: 4 });
    expect(d.contributions).toHaveLength(1);
    const block = d.contributions[0];
    expect(block).toMatchObject({ source: "event:travel", kind: "event" });
    expect(block.items).toHaveLength(2);
    const multi = block.items.find(i => i.text.includes("川西自驾"));
    expect(multi).toMatchObject({ date: eStart });
    expect(multi!.text).toContain(`${eStart}~${eEnd}`);
    expect(multi!.text).toContain("小张");
    const thisMonth = d.monthly.find(m => m.month === eStart.slice(0, 7));
    expect(thisMonth?.count).toBe(2);

    const v1 = await goalDetail(store, db, { ...goal, taskbookPolicy: "v1" }, today);
    expect(v1.monthly).toEqual([{ month: eStart.slice(0, 7), count: 2 }]);
    expect(v1.progress).toMatchObject({ current: 2, target: 4 });
    expect(v1.monthly).toHaveLength(1);
  });

  it("贡献来源:sources 块跟在主指标块后,与主指标同名的块去重", async () => {
    const start = dayjs(today).subtract(40, "day").format("YYYY-MM-DD");
    const end = dayjs(today).add(40, "day").format("YYYY-MM-DD");
    const d1 = dayjs(today).subtract(3, "day").format("YYYY-MM-DD");
    await store.updateText(dailyRel(d1), () =>
      `---\nhabits: {h_exercise: true}\nquantities: {q_weight01: 70.5}\nevents:\n  - {id: ev1, type: race, title: "半马", start: ${d1}}\n---\n`);
    await rebuildIndex(store, db);
    await upsertGoal(store, {
      year, title: "运动组合", status: "active", start, end,
      metric: { source: "habit:h_exercise", target: 10 },
      sources: ["quantity:q_weight01", "habit:h_exercise", "event:race"],
    });
    const { readGoal } = await import("@/lib/goals/goals");
    const goal = (await readGoal(store, `Personal/Goals/${year}/运动组合.md`))!;
    const d = await goalDetail(store, db, goal, today);

    expect(d.contributions.map((b) => b.source)).toEqual([
      "habit:h_exercise", "quantity:q_weight01", "event:race",
    ]);
    expect(d.contributions[1]).toMatchObject({ kind: "quantity" });
    expect(d.contributions[1].items).toEqual([{ date: d1, text: "+70.5" }]);
    expect(d.contributions[2]).toMatchObject({ kind: "event" });
    expect(d.contributions[2].items).toEqual([{ date: d1, text: "半马" }]);
  });
});
