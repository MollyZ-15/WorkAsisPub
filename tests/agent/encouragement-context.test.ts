import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "../vault/fact-fixture";
import { rebuildIndex } from "@/lib/stats/habits";
import { createTypedAchievement } from "@/lib/achievements/achievements";
import { buildEncouragementContext } from "@/lib/agent/encouragement-context";

let vaultDir: string;
let dataDir: string;

const TODAY = "2026-09-09";
const YESTERDAY = "2026-09-08";
const HABIT_SPORT = "h_yundong1"; // 运动
const HABIT_READ = "h_yuedu001"; // 阅读

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "encctx-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "encctx-data-"));
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/habits.json"),
    JSON.stringify({
      habits: [
        { id: HABIT_SPORT, name: "运动", freq: "daily" },
        { id: HABIT_READ, name: "阅读", freq: "daily" },
      ],
    })
  );
});

afterEach(async () => {
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

function store() {
  return new VaultStore(vaultDir);
}
function indexDb() {
  return path.join(dataDir, "index.db");
}

async function seedGoals(start = "2026-09-01", end = "2026-09-10") {
  await mkdir(path.join(vaultDir, "Personal/Goals/2026"), {
    recursive: true,
  });
  // habit 目标的 target 由周期×频率推导:每日习惯 × 10 天 → target 10
  await writeFile(
    path.join(vaultDir, "Personal/Goals/2026/运动10次.md"),
    `---\nstatus: active\nstart: ${start}\nend: ${end}\nmetric:\n  source: habit:${HABIT_SPORT}\n---\n`
  );
}

/** 给运动习惯补 count 条历史打卡(从昨天往前逐日),不含今天。 */
async function seedSportChecks(count: number) {
  const notes = new DailyNotes(store());
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(`${YESTERDAY}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - i);
    await notes.checkHabit(d.toISOString().slice(0, 10), HABIT_SPORT, true);
  }
}

async function seedTaskbook() {
  await store().writeTextUnique(
    "Personal/taskbook.json",
    JSON.stringify({
      version: 1,
      plans: [
        {
          id: "p1",
          goal: null,
          parentId: null,
          title: "写周报",
          notes: "",
          schedule: { precision: "day", start: TODAY, end: TODAY },
          state: "todo",
        },
        {
          id: "p2",
          goal: null,
          parentId: null,
          title: "交房租",
          notes: "",
          schedule: { precision: "day", start: "2026-09-01", end: "2026-09-05" },
          state: "todo",
        },
        {
          id: "p3",
          goal: null,
          parentId: null,
          title: "已完成的事",
          notes: "",
          schedule: { precision: "day", start: TODAY, end: TODAY },
          state: "done",
        },
      ],
      order: { categories: [], goals: {} },
      receipts: {},
    })
  );
}

async function seedBooks() {
  await mkdir(path.join(vaultDir, "Personal/Library"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/Library/活着.md"),
    `---\nstatus: reading\nprogress: 68\nlastReadAt: ${YESTERDAY}T10:00:00.000Z\n---\n`
  );
  await writeFile(
    path.join(vaultDir, "Personal/Library/旧书.md"),
    `---\nstatus: reading\nprogress: 10\nlastReadAt: 2026-08-01T10:00:00.000Z\n---\n`
  );
}

it("综合六类数据源:目标/打卡/成就/计划+DDL/读书/小记摘要", async () => {
  await seedGoals();
  await seedTaskbook();
  await seedBooks();
  // 昨天 7/10(70%),今天打卡后 8/10(80%)→ 当天刚跨过 80% 节点
  await seedSportChecks(7);
  await new DailyNotes(store()).checkHabit(TODAY, HABIT_SPORT, true);
  await new DailyNotes(store()).appendNote(TODAY, "今天状态不错");
  await rebuildIndex(store(), indexDb());
  await createTypedAchievement(store(), {
    title: "跑完第一个10公里",
    date: YESTERDAY,
    type: "manual",
  });
  await createTypedAchievement(store(), {
    title: "十天前的旧成就",
    date: "2026-08-30",
    type: "manual",
  });

  const ctx = await buildEncouragementContext(store(), indexDb(), TODAY);
  expect(ctx.nearGoal).toBe("运动10次(80%)");
  expect(ctx.doneGoal).toBeNull();
  expect(ctx.habitsDone).toEqual(["运动"]);
  expect(ctx.habitsTodo).toEqual(["阅读"]);
  expect(ctx.achievements).toEqual(["跑完第一个10公里(09-08)"]);
  expect(ctx.plansToday).toEqual(["写周报"]);
  expect(ctx.ddlToday).toEqual(["写周报"]);
  expect(ctx.ddlOverdue).toEqual(["交房租"]);
  expect(ctx.books).toEqual(["《活着》(68%)"]);
  expect(ctx.noteExcerpt).toContain("今天状态不错");
  expect(ctx.noteExcerpt).toContain("2026-09-09 今天");
});

it("已在 80% 之上的目标不再重复提及,只认当天跨节点", async () => {
  await seedGoals();
  // 昨天已 8/10(80%),今天 9/10(90%)→ 节点昨天就跨过了
  await seedSportChecks(8);
  await new DailyNotes(store()).checkHabit(TODAY, HABIT_SPORT, true);
  await rebuildIndex(store(), indexDb());

  const ctx = await buildEncouragementContext(store(), indexDb(), TODAY);
  expect(ctx.nearGoal).toBeNull();
  expect(ctx.doneGoal).toBeNull();
});

it("目标当天刚达成 → doneGoal 只在这一天出现", async () => {
  // 周期 08-31~09-09(10 天 → target 10),9 条历史打卡都在周期内
  await seedGoals("2026-08-31", "2026-09-09");
  // 昨天 9/10,今天 10/10 → 当天达成
  await seedSportChecks(9);
  await new DailyNotes(store()).checkHabit(TODAY, HABIT_SPORT, true);
  await rebuildIndex(store(), indexDb());

  const ctx = await buildEncouragementContext(store(), indexDb(), TODAY);
  expect(ctx.nearGoal).toBeNull();
  expect(ctx.doneGoal).toBe("运动10次");

  // 达成后的第二天:不再提及
  const next = await buildEncouragementContext(store(), indexDb(), "2026-09-10");
  expect(next.doneGoal).toBeNull();
});

it("单源失败按空降级,不影响其他源", async () => {
  await new DailyNotes(store()).checkHabit(TODAY, HABIT_SPORT, true);
  await rebuildIndex(store(), indexDb());
  // 损坏的 taskbook.json → readTaskbook 抛错
  await store().writeTextUnique("Personal/taskbook.json", "{not json");

  const ctx = await buildEncouragementContext(store(), indexDb(), TODAY);
  expect(ctx.habitsDone).toEqual(["运动"]);
  expect(ctx.plansToday).toEqual([]);
  expect(ctx.ddlToday).toEqual([]);
  expect(ctx.ddlOverdue).toEqual([]);
});

it("空 vault → 全空上下文,不抛错", async () => {
  const ctx = await buildEncouragementContext(store(), indexDb(), TODAY);
  expect(ctx.nearGoal).toBeNull();
  expect(ctx.habitsDone).toEqual([]);
  expect(ctx.achievements).toEqual([]);
  expect(ctx.books).toEqual([]);
  expect(ctx.noteExcerpt).toBe("");
});

it("reads dated recent diary prose before today's entry exists and sees late additions", async () => {
  const daily = new DailyNotes(store());
  await daily.appendNote(YESTERDAY, "昨天剪完视频啦！");
  await daily.appendNote("2026-09-06", "前三天的小事");
  await daily.appendNote("2026-09-05", "太久的旧事");
  await daily.appendNote("2026-09-10", "未来的事");
  const before = await buildEncouragementContext(store(), indexDb(), TODAY);
  expect(before.noteExcerpt).toContain("2026-09-08");
  expect(before.noteExcerpt).toContain("昨天剪完视频啦！");
  expect(before.noteExcerpt).toContain("前三天的小事");
  expect(before.noteExcerpt).not.toContain("太久的旧事");
  expect(before.noteExcerpt).not.toContain("未来的事");
  await daily.appendNote(YESTERDAY, "前面的内容".repeat(50) + "不过节奏比之前更好");
  const after = await buildEncouragementContext(store(), indexDb(), TODAY);
  expect(after.noteExcerpt).toContain("不过节奏比之前更好");
  expect(after.noteExcerpt).not.toBe(before.noteExcerpt);
});

it("ignores empty diary templates and retains the other dates if one file is unreadable", async () => {
  const daily = new DailyNotes(store());
  await daily.appendNote(TODAY, "### 高光时刻\n1.\n\n### 随口说说\n");
  await daily.appendNote(YESTERDAY, "昨天的小事");
  await mkdir(path.join(vaultDir, "Daily/2026/09/2026-09-07.md"), { recursive: true });
  const ctx = await buildEncouragementContext(store(), indexDb(), TODAY);
  expect(ctx.noteExcerpt).toContain("昨天的小事");
  expect(ctx.noteExcerpt).not.toContain("今天");
});
