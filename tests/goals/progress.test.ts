import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { rebuildIndex } from "@/lib/stats/habits";
import { goalProgress, listGoalsWithProgress } from "@/lib/goals/progress";
import { upsertGoal, readGoal, goalRel, type Goal } from "@/lib/goals/goals";
import { readTaskbook, mutateTaskbook } from "@/lib/taskbook/store";
import type { TaskPlan } from "@/lib/taskbook/types";
import { openCaldavDb, upsertMapping } from "@/lib/caldav/mapping";

let dir: string;
let dbPath: string;
let store: VaultStore;

const TODAY = "2026-09-08";

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-goalprog-"));
  dbPath = path.join(dir, "index.db");
  store = new VaultStore(dir);
  await mkdir(path.join(dir, "Daily"), { recursive: true });
  // Rebuild only indexes facts whose IDs have registered definitions.
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
    { id: "h_drawing1", name: "画画" },
    { id: "h_exercise", name: "运动" },
    { id: "h_readapp1", name: "微信读书" },
    { id: "h_readbook", name: "纸质书" },
  ] }));
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [
    { id: "q_words001", name: "雅思单词" },
    { id: "q_steps001", name: "步数" },
    { id: "q_saving01", name: "savings_personal" },
    { id: "q_saving02", name: "savings_shared" },
  ] }));
});
afterEach(() => { vi.unstubAllEnvs(); return rm(dir, { recursive: true, force: true }); });

/** 落一篇日记 fixture（只依赖 frontmatter 格式）。 */
async function writeDay(
  date: string,
  fm: { habits?: Record<string, boolean>; quantities?: Record<string, number> },
  body = ""
): Promise<void> {
  const lines: string[] = ["---"];
  if (fm.habits) {
    lines.push("habits:");
    for (const [k, v] of Object.entries(fm.habits)) lines.push(`  ${k}: ${v}`);
  }
  if (fm.quantities) {
    lines.push("quantities:");
    for (const [k, v] of Object.entries(fm.quantities)) lines.push(`  ${k}: ${v}`);
  }
  lines.push("---", "", body);
  await store.updateText(dailyRel(date), () => lines.join("\n"));
}

async function makeGoal(input: Parameters<typeof upsertGoal>[1]): Promise<Goal> {
  const rel = await upsertGoal(store, input);
  return (await readGoal(store, rel))!;
}

/** 往 taskbook 追加一条计划(U12 后 plans 进度的唯一来源)。 */
async function createPlan(p: Partial<TaskPlan> & { id: string; title: string }) {
  const snap = await readTaskbook(store);
  await mutateTaskbook(
    store,
    {
      operationId: `op-${p.id}`,
      expectedEtag: snap.etag,
      command: {
        kind: "create",
        plan: {
          goal: null,
          parentId: null,
          notes: "",
          schedule: { precision: "none" },
          state: "todo",
          ...p,
        },
      },
    },
    "2026-09-11T12:00:00Z"
  );
}

describe("目标进度计算", () => {
  it("excludes mapped read-only Apple events from every server goal progress consumer", async () => {
    const appDb = path.join(dir, "app.db");
    vi.stubEnv("APP_DB_PATH", appDb);
    const goal = await makeGoal({ year: 2026, title: "Leaves", status: "active", metric: { source: "plans" } });
    await createPlan({ id: "event", title: "Calendar", origin: "apple", goal: { rel: goal.rel }, state: "done" });
    await createPlan({ id: "task", title: "Task", goal: { rel: goal.rel } });
    const db = openCaldavDb(appDb);
    upsertMapping(db, { planId: "event", collectionUrl: "https://example.test/calendar/", objectHref: "https://example.test/event.ics", uid: "event", etag: "e1", direction: "pulled", kind: "event", snapshotHash: "h", recurrenceId: null });
    db.close();
    const before = await store.readFile("Personal/taskbook.json");
    expect(await goalProgress(store, dbPath, goal, TODAY)).toEqual({ current: 0, target: 1, value: 0 });
    expect((await listGoalsWithProgress(store, dbPath, TODAY))[0].progress).toEqual({ current: 0, target: 1, value: 0 });
    expect(await store.readFile("Personal/taskbook.json")).toBe(before);
  });
  it("habit 来源：周期内打卡次数 ÷ target，实时反映新打卡", async () => {
    await writeDay("2026-01-05", { habits: { h_drawing1: true } });
    await writeDay("2026-03-12", { habits: { h_drawing1: true, h_exercise: true } });
    await writeDay("2026-09-01", { habits: { h_drawing1: true } });
    await writeDay("2026-09-07", { habits: { h_drawing1: false } }); // 未打卡不计
    await writeDay("2025-12-31", { habits: { h_drawing1: true } }); // 周期外（去年）
    await rebuildIndex(store, dbPath);

    const goal = await makeGoal({
      year: 2026,
      title: "绘画10次",
      status: "active",
      metric: { source: "habit:h_drawing1", target: 10 },
    });
    let p = await goalProgress(store, dbPath, goal, TODAY);
    expect(p).toEqual({ value: 3 / 365, current: 3, target: 365 });

    // 新打卡 → 重建索引 → 进度实时变化，目标文件本身不写任何进度
    await writeDay("2026-09-08", { habits: { h_drawing1: true } });
    await rebuildIndex(store, dbPath);
    p = await goalProgress(store, dbPath, goal, TODAY);
    expect(p).toEqual({ value: 4 / 365, current: 4, target: 365 });
    const raw = await store.readFile(goalRel(2026, "绘画10次"));
    expect(raw).not.toContain("progress");
  });

  it("habit 来源：自定义周期（start/end）按周期计算", async () => {
    await writeDay("2026-09-10", { habits: { h_drawing1: true } }); // 周期起点前
    await writeDay("2026-09-20", { habits: { h_drawing1: true } });
    await writeDay("2026-10-01", { habits: { h_drawing1: true } });
    await writeDay("2026-11-05", { habits: { h_drawing1: true } }); // 周期结束后
    await rebuildIndex(store, dbPath);

    const goal = await makeGoal({
      year: 2026,
      title: "冲刺画画",
      status: "active",
      start: "2026-09-18",
      end: "2026-10-20",
      metric: { source: "habit:h_drawing1", target: 4 },
    });
    const p = await goalProgress(store, dbPath, goal, "2026-12-01");
    expect(p).toEqual({ value: 2 / 33, current: 2, target: 33 });
  });

  it("habit 来源：不计入 today 之后的日期", async () => {
    await writeDay("2026-09-08", { habits: { h_drawing1: true } });
    await writeDay("2026-12-25", { habits: { h_drawing1: true } }); // 相对 today 是未来
    await rebuildIndex(store, dbPath);

    const goal = await makeGoal({
      year: 2026,
      title: "绘画10次",
      status: "active",
      metric: { source: "habit:h_drawing1", target: 10 },
    });
    const p = await goalProgress(store, dbPath, goal, TODAY);
    expect(p.current).toBe(1);
  });

  it("library 来源：status=done 计数，finished 需在周期内", async () => {
    await mkdir(path.join(dir, "Personal/Library"), { recursive: true });
    const book = (fm: string) => `---\n${fm}\n---\n\n读后感\n`;
    await writeFile(
      path.join(dir, "Personal/Library/设计与生活.md"),
      book("title: 设计与生活\nstatus: done\nfinished: 2026-03-01"),
      "utf8"
    );
    await writeFile(
      path.join(dir, "Personal/Library/无日期读完.md"),
      book("title: 无日期读完\nstatus: done"), // 无 finished：计入
      "utf8"
    );
    await writeFile(
      path.join(dir, "Personal/Library/在读的书.md"),
      book("title: 在读的书\nstatus: reading\nprogress: 32"),
      "utf8"
    );
    await writeFile(
      path.join(dir, "Personal/Library/去年读完.md"),
      book("title: 去年读完\nstatus: done\nfinished: 2025-11-20"), // 周期外
      "utf8"
    );

    const goal = await makeGoal({
      year: 2026,
      title: "阅读10本书",
      status: "active",
      metric: { source: "library", target: 10 },
    });
    const p = await goalProgress(store, dbPath, goal, TODAY);
    expect(p).toEqual({ value: 0.2, current: 2, target: 10 });
  });

  it("quantity 来源：周期内累计 ÷ target", async () => {
    await writeDay("2026-01-10", { quantities: { q_words001: 100 } });
    await writeDay("2026-09-01", { quantities: { q_words001: 80, q_steps001: 9000 } });
    await writeDay("2026-09-08", { quantities: { q_words001: 120 } });
    await writeDay("2025-12-31", { quantities: { q_words001: 500 } }); // 周期外
    await rebuildIndex(store, dbPath);

    const goal = await makeGoal({
      year: 2026,
      title: "背完雅思单词",
      status: "active",
      metric: { source: "quantity:q_words001", target: 4500 },
    });
    const p = await goalProgress(store, dbPath, goal, TODAY);
    expect(p.current).toBe(300);
    expect(p.target).toBe(4500);
    expect(p.value).toBeCloseTo(300 / 4500);
  });

  it("plans consumers count eligible leaves, not roots or pool items", async () => {
    const goal = await makeGoal({
      year: 2026,
      title: "大网项目落地",
      status: "active",
      metric: { source: "plans" },
    });
    const linked = { rel: goal.rel };
    await createPlan({ id: "t_scope001", title: "敲定项目范围", goal: linked, state: "done" });
    await createPlan({ id: "t_proto001", title: "完成原型开发", goal: linked });
    await createPlan({ id: "t_child001", title: "子任务", goal: linked, parentId: "t_proto001" });
    await createPlan({ id: "t_child002", title: "Done leaf", goal: linked, parentId: "t_proto001", state: "done" });
    await createPlan({ id: "t_pool001", title: "Pool", goal: linked, inPool: true });
    await createPlan({ id: "t_other001", title: "无关计划" });

    const p = await goalProgress(store, dbPath, goal, TODAY);
    expect(p).toEqual({ value: 2 / 3, current: 2, target: 3 });
    expect((await listGoalsWithProgress(store, dbPath, TODAY)).find(row => row.goal.rel === goal.rel)?.progress).toEqual({ value: 2 / 3, current: 2, target: 3 });

    const artGoal = await makeGoal({
      year: 2026,
      title: "绘画10次",
      status: "active",
      metric: { source: "plans" },
    });
    await createPlan({ id: "t_art00001", title: "画一幅水彩小稿", goal: { rel: artGoal.rel }, state: "done" });
    const p2 = await goalProgress(store, dbPath, artGoal, TODAY);
    expect(p2).toEqual({ value: 1, current: 1, target: 1 });
  });

  it("manual 来源：frontmatter progress 百分比，钳到 0-100", async () => {
    const goal = await makeGoal({
      year: 2026,
      title: "学会摄影",
      status: "active",
      metric: { source: "manual" },
      progress: 40,
    });
    const p = await goalProgress(store, dbPath, goal, TODAY);
    expect(p).toEqual({ value: 0.4, current: 40, target: 100 });

    const rel = goalRel(2026, "学会摄影");
    await store.updateFrontmatter(rel, (d) => {
      d.progress = 130;
    });
    const p2 = await goalProgress(store, dbPath, (await readGoal(store, rel))!, TODAY);
    expect(p2.value).toBe(1);
  });

  it("无 metric 进度 0;未接入来源进度 0 且注明,不抛错", async () => {
    const g1 = await makeGoal({ year: 2026, title: "未定来源", status: "active" });
    expect((await goalProgress(store, dbPath, g1, TODAY)).value).toBe(0);

    const g2 = await makeGoal({
      year: 2026,
      title: "攒够80万",
      status: "active",
      metric: { source: "external:新增投入", target: 800000 },
    });
    const p = await goalProgress(store, dbPath, g2, TODAY);
    expect(p.value).toBe(0);
    expect(p.note).toContain("尚未接入");
  });
});

describe("多源求和与 event 来源", () => {
  async function writeEventDay(
    date: string,
    events: Array<{ id: string; type: string; title: string; start: string; end?: string }>,
  ): Promise<void> {
    const lines: string[] = ["---", "events:"];
    for (const e of events) {
      lines.push(`  - {id: ${e.id}, type: ${e.type}, title: "${e.title}", start: ${e.start}${e.end ? `, end: ${e.end}` : ""}}`);
    }
    lines.push("---", "");
    await store.updateText(dailyRel(date), () => lines.join("\n"));
  }

  it("rejects removed multi-quantity primary metrics without rewriting daily facts", async () => {
    await writeDay("2026-01-31", { quantities: { q_saving01: 3000, q_saving02: 2000 } });
    await writeDay("2026-02-28", { quantities: { q_saving01: 3500 } });
    await rebuildIndex(store, dbPath);

    await expect(makeGoal({
      year: 2026,
      title: "年攒十万",
      status: "active",
      metric: { source: "quantity:q_saving01 + quantity:q_saving02", target: 100000 },
    })).rejects.toThrow(/single owned quantity/);
    expect(await readGoal(store, goalRel(2026, "年攒十万"))).toBeNull();
  });

  it("habit 多源求和：任一来源打卡都计入", async () => {
    await writeDay("2026-03-01", { habits: { h_readapp1: true } });
    await writeDay("2026-03-02", { habits: { h_readbook: true } });
    await writeDay("2026-03-03", { habits: { h_readapp1: false } });
    await rebuildIndex(store, dbPath);

    const goal = await makeGoal({
      year: 2026,
      title: "读书300天",
      status: "active",
      metric: { source: "habit:h_readapp1 + habit:h_readbook", target: 300 },
    });
    const p = await goalProgress(store, dbPath, goal, TODAY);
    expect(p).toMatchObject({ current: 2, target: 730 });
  });

  it("event 来源：按事件个数计（多日=1），start 在周期内且不超过 today", async () => {
    await writeEventDay("2026-05-01", [
      { id: "ev1", type: "travel", title: "五一", start: "2026-05-01", end: "2026-05-05" },
    ]);
    await writeEventDay("2026-07-10", [{ id: "ev2", type: "travel", title: "单日", start: "2026-07-10" }]);
    await writeEventDay("2026-12-24", [{ id: "ev3", type: "travel", title: "未来", start: "2026-12-24", end: "2026-12-28" }]);
    await writeEventDay("2026-06-01", [{ id: "ev4", type: "social", title: "约饭", start: "2026-06-01" }]);
    await rebuildIndex(store, dbPath);

    const goal = await makeGoal({
      year: 2026,
      title: "旅行4次",
      status: "active",
      metric: { source: "event:travel", target: 4 },
    });
    const p = await goalProgress(store, dbPath, goal, TODAY);
    // ev1(多日计1)+ev2 计入；ev3 晚于 TODAY 不计；ev4 类型不符不计
    expect(p).toMatchObject({ current: 2, target: 4 });
  });
});
