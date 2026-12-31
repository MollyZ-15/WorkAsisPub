import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { getGateway } from "@/lib/agent/gateway";
import { upsertGoal } from "@/lib/goals/goals";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "../vault/fact-fixture";
import { deleteHabitDef, upsertHabitDef } from "@/lib/habits/definitions";
import { upsertQuantityDef } from "@/lib/quantities/definitions";
import { readTaskbook, mutateTaskbook } from "@/lib/taskbook/store";
import type { TaskPlan } from "@/lib/taskbook/types";
import { rebuildIndex } from "@/lib/stats/habits";
import { gatherReviewData, relForReviewId, reviewDates, reviewKindOf, type ReviewData } from "@/lib/review/data";
import { renderDataBrief, renderDataContext } from "@/lib/review/render";
import { readTemplate, writeTemplate, templateRel } from "@/lib/review/template";
import {
  confirmReview,
  generateReview,
  readConfirmed,
  reviewDue,
  reviewHistory,
  reviewStatus,
  streamReview,
  streamTemplate,
} from "@/lib/review/generate";
import { discardDraft, getDraft, markConfirmed, saveDraft } from "@/lib/review/store";
import { DELETE as reviewDELETE, GET as reviewGET } from "@/app/api/review/route";
import { POST as generatePOST } from "@/app/api/review/generate/route";
import { POST as confirmPOST } from "@/app/api/review/confirm/route";
import { PUT as templatePUT } from "@/app/api/review/template/route";
import { GET as historyGET } from "@/app/api/review/history/route";

let vaultDir: string;
let dataDir: string;
/** beforeEach 建的习惯/数量定义 ID;打卡与数量写入都以 ID 为键。 */
let earlyId: string;
let drawId: string;
let wordsId: string;

const WEEK = "2026-09-W2"; // 9/7 周一 ~ 9/13 周日
const MONTH = "2026-09";
const D1 = "2026-09-07";
const D2 = "2026-09-08";
const TODAY = "2026-09-09";

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "review-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "review-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  process.env.APP_DB_PATH = path.join(dataDir, "app.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  const defs = new VaultStore(vaultDir);
  earlyId = (await upsertHabitDef(defs, { name: "早起", freq: "daily" })).id;
  drawId = (await upsertHabitDef(defs, { name: "画画", freq: 3 })).id;
  wordsId = (await upsertQuantityDef(defs, { name: "雅思单词" })).id;
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.APP_DB_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

function store() {
  return new VaultStore(vaultDir);
}
function indexDb() {
  return path.join(dataDir, "index.db");
}
it("retains deleted review facts without scheduling deleted habits", async () => {
  await seedWeek();
  await deleteHabitDef(store(), earlyId);
  await deleteHabitDef(store(), drawId);
  const empty = await upsertHabitDef(store(), { name: "No history" });
  await deleteHabitDef(store(), empty.id);
  const undone = await upsertHabitDef(store(), { name: "Undone" });
  await new DailyNotes(store()).checkHabit(D1, undone.id, false);
  await deleteHabitDef(store(), undone.id);
  await rebuildIndex(store(), indexDb());
  const data = await gatherReviewData(store(), indexDb(), WEEK, TODAY);
  expect(data.habits).toEqual([
    { name: "早起", done: 2, scheduled: 0 },
    { name: "画画", done: 1, scheduled: 0 },
    { name: "Undone", done: 0, scheduled: 0 },
  ]);
});
function appDb() {
  return path.join(dataDir, "app.db");
}

/** U12 后复盘计划段取自 taskbook;按排期与区间相交计入。 */
async function addTask(p: Partial<TaskPlan> & { id: string; title: string }) {
  const snap = await readTaskbook(store());
  await mutateTaskbook(
    store(),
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
    "2026-09-14T12:00:00Z"
  );
}

async function seedWeek() {
  const daily = new DailyNotes(store());
  await daily.checkHabit(D1, earlyId, true);
  await daily.checkHabit(D2, earlyId, true);
  await daily.checkHabit(D2, drawId, true);
  await daily.appendNote(D1, "周一开工,效率不错");
  await daily.appendNote(D2, "画了一幅小水彩");
  await daily.addQuantity(D1, wordsId, 50);
  await addTask({ id: "t_weekly01", title: "写周报", schedule: { precision: "day", start: D1, end: D1 }, state: "done" });
  await addTask({ id: "t_run0001", title: "跑步 5km", schedule: { precision: "day", start: D2, end: D2 } });
  await rebuildIndex(store(), indexDb());
}

describe("reviewKindOf / reviewDue", () => {
  it("id 类型识别", () => {
    expect(reviewKindOf(WEEK)).toBe("week");
    expect(reviewKindOf(MONTH)).toBe("month");
    expect(reviewKindOf("2026")).toBe("year");
    expect(reviewKindOf("2026-09-09")).toBeNull();
  });
  it("year dates include the complete leap year; review paths are separate", () => {
    const dates = reviewDates("2024");
    expect(dates).toHaveLength(366);
    expect(dates[0]).toBe("2024-01-01");
    expect(dates.at(-1)).toBe("2024-12-31");
    expect(dates).toContain("2024-02-29");
    expect(relForReviewId("2024")).toBe("Personal/Reviews/2024/2024.md");
    expect(relForReviewId(WEEK)).toBe(`Personal/Reviews/2026/09/${WEEK}.md`);
    expect(relForReviewId(MONTH)).toBe(`Personal/Reviews/2026/09/${MONTH}.md`);
    expect(() => relForReviewId("../2024")).toThrow();
    expect(reviewDates("2026-09-W1")).toEqual(["2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-05", "2026-09-06"]);
    expect(reviewDates("2026-W01")).toEqual(["2025-12-29", "2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"]);
    expect(relForReviewId("2026-W01", "work")).toBe("Work/Reviews/2025/12/2026-W01.md");
    expect(reviewKindOf("2026-W02")).toBeNull();
  });
  it("周复盘:周日 21:30 到期(可配),仅本周", () => {
    // 2026-09-13 是周日,属于 2026-09-W2
    expect(reviewDue(WEEK, new Date("2026-09-13T22:00:00"))).toBe(true);
    expect(reviewDue(WEEK, new Date("2026-09-13T20:00:00"))).toBe(false);
    // 周三还没到期
    expect(reviewDue(WEEK, new Date("2026-09-09T22:00:00"))).toBe(false);
    // 不是当前周不触发
    expect(reviewDue("2026-09-W1", new Date("2026-09-13T22:00:00"))).toBe(false);
  });
  it("月复盘:每月 1 号起上月到期", () => {
    expect(reviewDue("2026-08", new Date("2026-09-01T08:00:00"))).toBe(true);
    expect(reviewDue("2026-09", new Date("2026-09-01T08:00:00"))).toBe(false);
  });
});

it("uses one full weekly review across November and December while preserving historical fragments", async () => {
  const fullWeek = "2026-W49";
  const november = "2026-11-W6";
  const december = "2026-12-W1";
  saveDraft(appDb(), november, "week", "11 月存留的草稿");
  saveDraft(appDb(), december, "week", "12 月存留的草稿");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    for (const date of ["2026-11-30", "2026-12-01", "2026-12-06"]) {
      vi.setSystemTime(new Date(`${date}T12:00:00`));
      const current = await reviewGET(new Request("http://test/api/review"));
      expect(await current.json()).toMatchObject({ id: fullWeek, status: "none", generationPending: false });
    }
    expect(reviewDue(fullWeek, new Date("2026-12-06T21:30:00"))).toBe(true);
    expect(reviewDue(december, new Date("2026-12-06T21:30:00"))).toBe(false);
    const daily = new DailyNotes(store());
    await daily.appendNote("2026-11-30", "十一月最后一天记下的一件事");
    await daily.appendNote("2026-12-01", "十二月第一天记下的另一件事");
    await daily.appendNote("2026-12-07", "下周才发生的事");
    const focus = await gatherReviewData(store(), indexDb(), fullWeek, "2026-12-06");
    expect(focus).toMatchObject({ from: "2026-11-30", to: "2026-12-06", notes: [
      { date: "2026-11-30", text: "十一月最后一天记下的一件事" },
      { date: "2026-12-01", text: "十二月第一天记下的另一件事" },
    ] });
    expect((await (await reviewGET(new Request(`http://test/api/review?id=${november}`))).json()).draft).toBe("11 月存留的草稿");
    expect((await (await reviewGET(new Request(`http://test/api/review?id=${december}`))).json()).draft).toBe("12 月存留的草稿");
  } finally { vi.useRealTimers(); }
});

describe("模板", () => {
  it("缺失时默认模板落盘;改写后读取新内容", async () => {
    const t1 = await readTemplate(store(), "week", WEEK);
    expect(t1).toContain("{{ai:");
    expect(t1).toContain("{{manual:");
    expect(t1).not.toContain("{{data}}"); // 数据分析小节已从默认模板移除
    const raw = await readFile(path.join(vaultDir, templateRel("week")), "utf8");
    expect(raw).toContain("{{ai:");

    await writeTemplate(store(), "week", "# 自定义\n\n## 只有数据\n{{data}}\n");
    const t2 = await readTemplate(store(), "week", WEEK);
    expect(t2).toContain("自定义");
    expect(t2).not.toContain("{{ai:");
  });
  it("空模板拒绝写入", async () => {
    await expect(writeTemplate(store(), "week", "  ")).rejects.toThrow();
  });
});

describe("数据区", () => {
  it("year aggregates all months, weeks, daily plans and full-year daily data", async () => {
    await seedWeek();
    await addTask({ id: "t_jan00001", title: "January plan", schedule: { precision: "month", start: "2026-01", end: "2026-01" } });
    await addTask({ id: "t_dec00001", title: "December plan", schedule: { precision: "day", start: "2026-12-28", end: "2026-12-31" } });
    await new DailyNotes(store()).appendNote("2026-12-31", "Year end");
    const d = await gatherReviewData(store(), indexDb(), "2026", TODAY);
    expect([d.from, d.to]).toEqual(["2026-01-01", "2026-12-31"]);
    expect(d.kind).toBe("year");
    expect(d.habits.find((h) => h.name === "早起")).toEqual({ name: "早起", done: 2, scheduled: 365 });
    expect(d.plans).toEqual({ done: 1, total: 4 });
    expect(d.notes.at(-1)).toEqual({ date: "2026-12-31", text: "Year end" });
  });
  it("打卡/计划/数量/小记与统计引擎同口径", async () => {
    await seedWeek();
    await new DailyNotes(store()).appendNote("2026-09-09", "加班到很晚");
    const d = await gatherReviewData(store(), indexDb(), WEEK, TODAY);
    expect(d.from).toBe(D1);
    expect(d.to).toBe("2026-09-13");
    const early = d.habits.find((h) => h.name === "早起")!;
    expect(early.done).toBe(2);
    expect(early.scheduled).toBe(7); // daily
    const draw = d.habits.find((h) => h.name === "画画")!;
    expect(draw.done).toBe(1);
    expect(draw.scheduled).toBe(3); // 每周 3 次摊天
    expect(d.plans).toEqual({ done: 1, total: 2 });
    expect(d.quantities).toEqual([{ name: "雅思单词", total: 50 }]);
    expect(d.notes.map((n) => n.date)).toEqual([D1, D2, "2026-09-09"]);

    const brief = renderDataBrief(d);
    expect(brief).toContain("早起 2/7");
    expect(brief).toContain("计划完成:1/2(50%)");
    expect(brief).toContain("数量记录:雅思单词 50");
  });

});

describe("数据区渲染", () => {
  const base: ReviewData = {
    id: WEEK,
    kind: "week",
    from: D1,
    to: "2026-09-13",
    habits: [],
    plans: { done: 0, total: 0 },
    goals: [],
    quantities: [],
    notes: [],
  };

  it("文档面只列有内容的项:0% 目标、无排期无打卡的习惯、小记摘录都不出现", () => {
    const brief = renderDataBrief({
      ...base,
      habits: [
        { name: "画画", done: 0, scheduled: 0 },
        { name: "已停用", done: 2, scheduled: 0 },
        { name: "运动", done: 0, scheduled: 7 },
      ],
      goals: [
        { title: "全球旅行", category: "快乐生活", progress: 0 },
        { title: "博览群书", category: "自我提升", progress: 41.7 },
        { title: "无指标目标", category: "生活", progress: null },
      ],
      notes: [{ date: D1, text: "今天很开心" }],
    });
    expect(brief).not.toContain("画画");
    expect(brief).toContain("已停用 2 次"); // 已删除习惯保留历史事实
    expect(brief).toContain("运动 0/7"); // 有排期的 0 次是缺口,要显示
    expect(brief).toContain("目标进度:博览群书 41.7%");
    expect(brief).not.toContain("全球旅行"); // 0% 不列
    expect(brief).not.toContain("无指标目标"); // 不可评估不列
    expect(brief).not.toContain("小记摘录");
    expect(brief).not.toContain("计划完成"); // total 为 0
  });

  it("AI 面保留全量:0% 目标、分类与小记摘录都在,且以 brief 打头", () => {
    const context = renderDataContext({
      ...base,
      goals: [{ title: "全球旅行", category: "快乐生活", progress: 0 }],
      notes: [{ date: D1, text: "今天很开心" }],
    });
    expect(context).toContain("全球旅行(快乐生活) 0%");
    expect(context).toContain("小记摘录");
    expect(context).toContain("今天很开心");
    expect(context.startsWith("- 区间:")).toBe(true);
  });
});

describe("生成与确认", () => {
  it("returns a saved review within five seconds when the followup stream stalls", async () => {
    vi.useFakeTimers();
    const started = Promise.withResolvers<void>();
    const stalled = Promise.withResolvers<void>();
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      started.resolve();
      yield "partial suggestion";
      await stalled.promise;
      yield "late suggestion";
    });
    const returned = vi.fn();
    const pending = confirmReview(store(), appDb(), "2026", "Manual review").then(returned);
    try {
      await started.promise;
      expect(getDraft(appDb(), "2026")).toMatchObject({ status: "confirmed", suggestion: null });
      expect(await readConfirmed(store(), "2026")).toBe("Manual review");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(returned).toHaveBeenCalledWith({ suggestion: "" });
      expect(vi.getTimerCount()).toBe(0);
      stalled.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(getDraft(appDb(), "2026")?.suggestion).toBeNull();
    } finally {
      stalled.resolve();
      await pending;
      chat.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each([false, true])("cleans the followup timer on completion (failure: %s)", async (fail) => {
    vi.useFakeTimers();
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      if (fail) throw new Error("AI unavailable");
      yield JSON.stringify({ achievements: ["Useful suggestion"], plans: [] });
    });
    try {
      expect(await confirmReview(store(), appDb(), "2026", "Manual review"))
        .toEqual({ suggestion: fail ? "" : "### 成就卡建议\n- Useful suggestion" });
      expect(getDraft(appDb(), "2026")?.suggestion).toBe(fail ? null : JSON.stringify({ achievements: ["Useful suggestion"], plans: [] }));
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      chat.mockRestore();
      vi.useRealTimers();
    }
  });

  it("生成初稿:AI 段预写、手写区留空提示;默认模板不含数据区", async () => {
    await seedWeek();
    const content = await generateReview(store(), indexDb(), appDb(), WEEK, TODAY);
    expect(content).toContain(`${WEEK} 周复盘`);
    // 数据分析小节已从默认模板移除:数字只进 AI 上下文,不落文档。
    expect(content).not.toContain("早起 2/7");
    expect(content).not.toContain("mock 回复");
    expect(content).not.toContain("复盘期间:");
    expect(content).toContain("当前为演示模式，未生成 AI 分析");
    expect(content.match(/当前为演示模式/g)).toHaveLength(1);
    expect(content).toContain("✍️ 写下本周值得感恩的人或事");
    expect(getDraft(appDb(), WEEK)?.status).toBe("draft");
    expect(await reviewStatus(store(), appDb(), WEEK)).toBe("draft");
  });

  it("周复盘不照搬日记的今天：重写后才输出，避免错误文本流入草稿", async () => {
    await seedWeek();
    const data = await gatherReviewData(store(), indexDb(), WEEK, TODAY);
    data.notes = [{ date: "2026-09-13", text: "今天做了根管治疗，医生好温柔哦，希望后续顺利。" }];
    await store().updateText("workasis/prompts/review-generate.md", () => "保留日记原话。{{instruction}}\n{{dataBlock}}");
    let calls = 0;
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      yield ++calls === 1 ? "今天做了根管治疗，医生很温柔。" : "周末去做了根管治疗，医生很温柔，希望后续顺利。";
    });
    try {
      let streamed = "";
      for await (const chunk of streamTemplate(store(), "{{ai:本周高光}}", WEEK, data)) streamed += chunk;
      expect(streamed).not.toContain("今天");
      expect(streamed).toContain("周末去做了根管治疗");
      expect(calls).toBe(2);
      expect(chat.mock.calls[0][1]).toContain("优先于模板中保留原话的要求");
      expect(chat.mock.calls[0][1]).toContain("2026-09-07 至 2026-09-13");
    } finally { chat.mockRestore(); }
  });

  it("长段摘抄小记时先压缩重写，但不改动原始小记", async () => {
    await seedWeek();
    const data = await gatherReviewData(store(), indexDb(), WEEK, TODAY);
    const original = "这次视频从周二完成一半到周四基本就绪最后周末正式剪完虽然反馈不是很多但我觉得节奏比前两次都要好一些";
    data.notes = [{ date: "2026-09-13", text: original }];
    let calls = 0;
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      yield ++calls === 1 ? original : "视频剪完啦，这次节奏比前两次更好一些。";
    });
    try {
      let result = "";
      for await (const chunk of streamTemplate(store(), "{{ai:本周高光}}", WEEK, data)) result += chunk;
      expect(result).toBe("视频剪完啦，这次节奏比前两次更好一些。");
      expect(data.notes[0].text).toBe(original);
      expect(calls).toBe(2);
    } finally { chat.mockRestore(); }
  });

  it.each(["2026-09-W2", "2026-09", "2026"])("%s 局部重写后仍有相对日期时保留文字并标记待核对", async (id) => {
    await seedWeek();
    await writeTemplate(store(), reviewKindOf(id)!, "{{ai:总结本期}}");
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () { yield "今天把账单处理完了。"; });
    try {
      const content = await generateReview(store(), indexDb(), appDb(), id, TODAY);
      expect(content).toContain("> ⚠️ 待核对：相对日期需要核对\n>\n> 今天把账单处理完了。");
      expect(getDraft(appDb(), id)?.content).toBe(content);
      expect(chat).toHaveBeenCalledTimes(2);
    } finally { chat.mockRestore(); }
  });

  it("streamTemplate:数据区先到达,AI 小节检查通过后整段产出", async () => {
    await seedWeek();
    await writeTemplate(store(), "week", "# {{id}}\n{{data}}\n## AI\n{{ai:总结本周}}\n## 手写\n{{manual:随便写}}\n");
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      yield "本周";
      yield "不错";
    });
    try {
      const data = await gatherReviewData(store(), indexDb(), WEEK, TODAY);
      const gen = streamTemplate(store(), "# {{id}}\n{{data}}\n## AI\n{{ai:总结本周}}\n## 手写\n{{manual:随便写}}\n", WEEK, data);
      const chunks: string[] = [];
      for (;;) {
        const step = await gen.next();
        if (step.done) {
          expect(step.value).toContain("本周不错");
          expect(step.value).toContain("早起 2/7");
          expect(step.value).toContain("✍️ 随便写");
          break;
        }
        chunks.push(step.value);
      }
      const joined = chunks.join("");
      // 数据区在 AI 文本之前出现
      expect(joined.indexOf("早起 2/7")).toBeLessThan(joined.indexOf("本周"));
      // AI 小节通过检查后整段到达，不泄露待修正的初稿
      const aiStart = joined.indexOf("本周");
      const firstDelta = chunks.find((c) => c.includes("本周"));
      expect(firstDelta).toContain("不错");
      expect(aiStart).toBeGreaterThanOrEqual(0);
    } finally {
      chat.mockRestore();
    }
  });

  it("streamReview:流式产出后草稿落盘;generateReview 与流式全文一致", async () => {
    await seedWeek();
    // 自定义模板带 {{data}},保住数据区在整条生成链路里的覆盖。
    await writeTemplate(store(), "week", "# {{id}}\n\n{{data}}\n\n## 高光\n{{ai:总结本周}}\n");
    const gen = streamReview(store(), indexDb(), appDb(), WEEK, TODAY);
    let streamed = "";
    let saved = "";
    for (;;) {
      const step = await gen.next();
      if (step.done) {
        saved = step.value;
        break;
      }
      streamed += step.value;
    }
    expect(getDraft(appDb(), WEEK)?.content).toBe(saved);
    expect(saved).toContain("早起 2/7");
    expect(streamed).toContain("早起 2/7");
  });

  it.each([false, true])("draft sections preserve analysis but reject echoed prompts (echo: %s)", async (echo) => {
    await seedWeek();
    await writeTemplate(store(), "week", "# {{id}}\n\n{{data}}\n\n## 高光\n{{ai:总结本周}}\n");
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* (_session, prompt) {
      yield echo ? prompt : "完成了一幅水彩，是本周值得记住的进展。";
    });
    try {
      const content = await generateReview(store(), indexDb(), appDb(), WEEK, TODAY);
      expect(content).not.toContain("复盘期间:");
      expect(content.match(/早起 2\/7/g)).toHaveLength(1);
      expect(content.includes("AI 返回了重复数据")).toBe(echo);
      expect(content.includes("完成了一幅水彩")).toBe(!echo);
    } finally {
      chat.mockRestore();
    }
  });

  it("确认保存落独立复盘文件,Obsidian 可见;状态转已完成", async () => {
    await seedWeek();
    await generateReview(store(), indexDb(), appDb(), WEEK, TODAY);
    const { suggestion } = await confirmReview(
      store(),
      appDb(),
      WEEK,
      "# 我的复盘\n\n本周不错。"
    );
    expect(suggestion).toBe("");
    const raw = await readFile(path.join(vaultDir, relForReviewId(WEEK)), "utf8");
    expect(raw).not.toContain("<!-- workasis:review:start -->");
    expect(raw).toContain("本周不错。");
    expect(await reviewStatus(store(), appDb(), WEEK)).toBe("confirmed");
    expect(await readConfirmed(store(), WEEK)).toBe("# 我的复盘\n\n本周不错。");
  });

  it("confirmation never changes plan notes", async () => {
    // 模拟旧骨架(无复盘区)
    const legacyPlanRel = `Personal/Plans/${WEEK}.md`;
    await store().updateText(legacyPlanRel, () =>
      `# ${WEEK} 周计划\n\n- [ ] 旧条目\n`
    );
    const before = await store().readFile(legacyPlanRel);
    await confirmReview(store(), appDb(), WEEK, "复盘正文");
    const raw = await readFile(path.join(vaultDir, legacyPlanRel), "utf8");
    expect(raw).toContain("- [ ] 旧条目");
    expect(raw).toBe(before);
    expect(await readConfirmed(store(), WEEK)).toBe("复盘正文");
  });

  it("改模板后下次生成按新模板", async () => {
    await writeTemplate(store(), "week", "# 定制 {{id}}\n\n## 数据\n{{data}}\n\n## 一句\n{{ai:一句话总结}}\n");
    const content = await generateReview(store(), indexDb(), appDb(), WEEK, TODAY);
    expect(content).toContain(`定制 ${WEEK}`);
    expect(content).toContain("## 一句");
    expect(content).not.toContain("感恩");
  });

  it("历史复盘递归列出已确认的周/月/年文件", async () => {
    await confirmReview(store(), appDb(), WEEK, "W2 复盘内容");
    await confirmReview(store(), appDb(), MONTH, "9 月复盘内容");
    await confirmReview(store(), appDb(), "2025", "2025 review");
    await confirmReview(store(), appDb(), "2026-01", "January review");
    await store().updateText(relForReviewId("2024"), () => "  \n");
    await store().updateText("Personal/Plans/2023-01.md", () => "<!-- workasis:review:start -->\nlegacy\n<!-- workasis:review:end -->");
    const items = await reviewHistory(store());
    expect(items.map((i) => i.id)).toEqual([WEEK, MONTH, "2026-01", "2025"]);
    expect(items.at(-1)?.kind).toBe("year");
    expect(items[0].kind).toBe("week");
    expect(items[0].excerpt).toContain("W2 复盘内容");
  });

  it("confirmReview:Markdown 建议直接校验通过并落库", async () => {
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      yield "### 成就卡建议\n- 完成水彩";
      yield "画一幅\n\n### 下期计划建议\n- 每周一幅";
    });
    try {
      const { suggestion } = await confirmReview(store(), appDb(), WEEK, "本周不错");
      expect(suggestion).toBe("### 成就卡建议\n- 完成水彩画一幅\n\n### 下期计划建议\n- 每周一幅");
      expect(getDraft(appDb(), WEEK)?.suggestion).toBe("### 成就卡建议\n- 完成水彩画一幅\n\n### 下期计划建议\n- 每周一幅");
    } finally {
      chat.mockRestore();
    }
  });

  it("confirmReview:Markdown 建议形态非法(散文/超条数)按无建议处理", async () => {
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      yield "本周表现很好,继续保持哦!";
    });
    try {
      const { suggestion } = await confirmReview(store(), appDb(), WEEK, "本周不错");
      expect(suggestion).toBe("");
      expect(getDraft(appDb(), WEEK)?.suggestion).toBeNull();
    } finally {
      chat.mockRestore();
    }
  });
});

describe("API", () => {
  it.each([WEEK, MONTH, "2026"])("edits and explicitly deletes confirmed review %s", async (id) => {
    await confirmReview(store(), appDb(), id, "Original review");
    const res = await confirmPOST(new Request("http://test/api/review/confirm", {
      method: "POST", body: JSON.stringify({ id, content: "Edited review" }),
    }));
    expect(res.status).toBe(200);
    await res.text(); // 消费建议流
    expect(await readConfirmed(store(), id)).toBe("Edited review");
    expect((await reviewHistory(store())).find((item) => item.id === id)?.excerpt).toBe("Edited review");
    const removed = await reviewDELETE(new Request(`http://test/api/review?id=${id}&scope=confirmed`, { method: "DELETE" }));
    expect(removed.status).toBe(200);
    await expect(readFile(path.join(vaultDir, relForReviewId(id)), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    expect(getDraft(appDb(), id)).toBeNull();
    expect((await reviewHistory(store())).some((item) => item.id === id)).toBe(false);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(id === MONTH ? "2026-10-01T12:00:00" : "2026-09-13T22:00:00"));
    try {
      expect(await (await reviewGET(new Request(`http://test/api/review?id=${id}`))).json())
        .toMatchObject({ status: "none", confirmed: null, suggestion: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it("hides legacy full replies and only exposes structured suggestions", async () => {
    await confirmReview(store(), appDb(), WEEK, "Review body");
    markConfirmed(appDb(), WEEK, "Review body", "mock 回复: Review body");
    const get = async () => (await reviewGET(new Request(`http://test/api/review?id=${WEEK}`))).json();
    expect((await get()).suggestion).toBeNull();
    markConfirmed(appDb(), WEEK, "Review body", JSON.stringify({ achievements: ["Ship feature"], plans: ["Plan next release"] }));
    expect((await get()).suggestion).toBe("### 成就卡建议\n- Ship feature\n\n### 下期计划建议\n- Plan next release");
    await store().updateText(relForReviewId(WEEK), () => "Edited in Obsidian");
    expect((await get()).suggestion).toBeNull();
  });

  it.each(["edit", "delete"])("late suggestions cannot undo a review %s", async (action) => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      started.resolve();
      await release.promise;
      yield JSON.stringify({ achievements: ["Ship feature"], plans: [] });
    });
    const pending = confirmReview(store(), appDb(), WEEK, "Original review");
    try {
      await started.promise;
      if (action === "delete") {
        await reviewDELETE(new Request(`http://test/api/review?id=${WEEK}&scope=confirmed`, { method: "DELETE" }));
      } else {
        chat.mockImplementation(async function* () { yield ""; });
        await confirmReview(store(), appDb(), WEEK, "Edited review");
      }
      release.resolve();
      expect(await pending).toEqual({ suggestion: "" });
      if (action === "delete") expect(getDraft(appDb(), WEEK)).toBeNull();
      else expect(getDraft(appDb(), WEEK)).toMatchObject({ content: "Edited review", suggestion: null });
    } finally {
      release.resolve();
      await pending;
      chat.mockRestore();
    }
  });

  it.each([WEEK, MONTH, "2026"])("discard persists none for %s and permits explicit regeneration", async (id) => {
    await generateReview(store(), indexDb(), appDb(), id, TODAY);
    expect((await reviewDELETE(new Request(`http://test/api/review?id=${id}`, { method: "DELETE" }))).status).toBe(200);
    expect(getDraft(appDb(), id)).toBeNull();
    // Even when lazy generation is due, refreshing must not recreate the draft.
    vi.useFakeTimers();
    vi.setSystemTime(new Date(id === MONTH ? "2026-10-01T12:00:00" : "2026-09-13T22:00:00"));
    try {
      const body = await (await reviewGET(new Request(`http://test/api/review?id=${id}`))).json();
      expect(body).toMatchObject({ status: "none", draft: null, confirmed: null });
    } finally {
      vi.useRealTimers();
    }
    expect((await reviewDELETE(new Request(`http://test/api/review?id=${id}`, { method: "DELETE" }))).status).toBe(200);
    await generateReview(store(), indexDb(), appDb(), id, TODAY);
    expect(await reviewStatus(store(), appDb(), id)).toBe("draft");
  });

  it("rejects invalid discard IDs and preserves confirmed files and records", async () => {
    for (const query of ["", "?id=oops", "?id=../2026"]) {
      expect((await reviewDELETE(new Request(`http://test/api/review${query}`, { method: "DELETE" }))).status).toBe(400);
    }
    await confirmReview(store(), appDb(), WEEK, "Keep this review");
    const before = getDraft(appDb(), WEEK);
    expect((await reviewDELETE(new Request(`http://test/api/review?id=${WEEK}`, { method: "DELETE" }))).status).toBe(409);
    discardDraft(appDb(), WEEK);
    saveDraft(appDb(), WEEK, "week", "Must not replace confirmed");
    expect(getDraft(appDb(), WEEK)).toEqual(before);
    expect(await readConfirmed(store(), WEEK)).toBe("Keep this review");
    await expect(generateReview(store(), indexDb(), appDb(), WEEK, TODAY)).rejects.toThrow("已确认");
  });

  it("protects vault-only confirmed reviews from discard", async () => {
    await store().updateText(relForReviewId(WEEK), () => "Written in Obsidian");
    expect((await reviewDELETE(new Request(`http://test/api/review?id=${WEEK}`, { method: "DELETE" }))).status).toBe(409);
    expect(await readConfirmed(store(), WEEK)).toBe("Written in Obsidian");
  });

  it.each(["discard", "confirm"])("late generation cannot undo %s", async (action) => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* (session) {
      if (session.startsWith("review-gen:")) {
        started.resolve();
        await release.promise;
      }
      yield "Generated text";
    });
    const pending = generateReview(store(), indexDb(), appDb(), WEEK, TODAY);
    const rejected = expect(pending).rejects.toThrow(action === "discard" ? "已丢弃" : "已确认");
    try {
      await started.promise;
      if (action === "discard") {
        await reviewDELETE(new Request(`http://test/api/review?id=${WEEK}`, { method: "DELETE" }));
      } else {
        await confirmReview(store(), appDb(), WEEK, "Confirmed while generating");
      }
      release.resolve();
      await rejected;
      expect(await reviewStatus(store(), appDb(), WEEK)).toBe(action === "discard" ? "none" : "confirmed");
      if (action === "discard") expect(getDraft(appDb(), WEEK)).toBeNull();
      else expect(getDraft(appDb(), WEEK)?.content).toBe("Confirmed while generating");
    } finally {
      release.resolve();
      await pending.catch(() => {});
      chat.mockRestore();
    }
  });

  it("year template, generation and draft storage cover the full year", async () => {
    const initial = await (await reviewGET(new Request("http://test/api/review?id=2026"))).json();
    expect(initial.kind).toBe("year");
    expect(initial.template).toContain("本年总结");
    const template = await templatePUT(new Request("http://test/api/review/template", {
      method: "PUT", body: JSON.stringify({ kind: "year", content: "# {{id}} year\n{{data}}\n{{manual:Your reflections}}" }),
    }));
    expect(template.status).toBe(200);
    const gen = await generatePOST(new Request("http://test/api/review/generate", {
      method: "POST", body: JSON.stringify({ id: "2026" }),
    }));
    expect(gen.status).toBe(200);
    expect(gen.headers.get("content-type")).toContain("text/plain");
    await gen.text(); // 消费流,草稿才落盘
    expect(getDraft(appDb(), "2026")?.kind).toBe("year");
    expect(getDraft(appDb(), "2026")?.content).toContain("2026-01-01 ~ 2026-12-31(365 天)");
  });

  it("manual year confirmation succeeds without a draft or working AI", async () => {
    const previousBackend = process.env.AGENT_BACKEND;
    process.env.AGENT_BACKEND = "unavailable";
    try {
      // No draft is required for this different year.
      const conf = await confirmPOST(new Request("http://test/api/review/confirm", {
        method: "POST", body: JSON.stringify({ id: "2025", content: "My manual year review" }),
      }));
      expect(conf.status).toBe(200);
      expect(await conf.text()).toBe(""); // 建议可选:后端不可用 → 空流
      expect(getDraft(appDb(), "2025")).toMatchObject({ kind: "year", status: "confirmed", suggestion: null });
      expect(await readConfirmed(store(), "2025")).toBe("My manual year review");
      const got = await (await reviewGET(new Request("http://test/api/review?id=2025"))).json();
      expect(got.status).toBe("confirmed");
    } finally {
      if (previousBackend === undefined) delete process.env.AGENT_BACKEND;
      else process.env.AGENT_BACKEND = previousBackend;
    }
  });
  it("GET 返回三态与模板;非法 id 400", async () => {
    const res = await reviewGET(
      new Request(`http://test/api/review?id=${WEEK}`)
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; template: string };
    expect(body.status).toBe("none");
    expect(body.template).toContain("{{ai:");

    const bad = await reviewGET(new Request("http://test/api/review?id=oops"));
    expect(bad.status).toBe(400);
  });

  it("POST generate → GET draft → POST confirm 全链路", async () => {
    await seedWeek();
    await writeTemplate(store(), "week", "# {{id}}\n\n{{data}}\n\n## 高光\n{{ai:总结本周}}\n");
    const gen = await generatePOST(
      new Request("http://test/api/review/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: WEEK }),
      })
    );
    expect(gen.status).toBe(200);
    const streamed = await gen.text();
    expect(streamed).toContain("早起 2/7");

    const got = (await (
      await reviewGET(new Request(`http://test/api/review?id=${WEEK}`))
    ).json()) as { status: string; draft: string | null };
    expect(got.status).toBe("draft");
    expect(got.draft).toContain("早起 2/7");

    const conf = await confirmPOST(
      new Request("http://test/api/review/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: WEEK, content: "确认版复盘" }),
      })
    );
    expect(conf.status).toBe(200);
    await conf.text(); // 消费建议流
    const after = (await (
      await reviewGET(new Request(`http://test/api/review?id=${WEEK}`))
    ).json()) as { status: string; confirmed: string | null };
    expect(after.status).toBe("confirmed");
    expect(after.confirmed).toBe("确认版复盘");

    const hist = (await (await historyGET(new Request("http://test/api/review/history"))).json()) as {
      items: Array<{ id: string }>;
    };
    expect(hist.items.map((i) => i.id)).toContain(WEEK);
  });

  it("PUT template 校验 kind 与内容", async () => {
    const bad = await templatePUT(
      new Request("http://test/api/review/template", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "day", content: "x" }),
      })
    );
    expect(bad.status).toBe(400);
    const ok = await templatePUT(
      new Request("http://test/api/review/template", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "month", content: "# 月模板\n{{data}}\n" }),
      })
    );
    expect(ok.status).toBe(200);
    expect(await readTemplate(store(), "month", MONTH)).toContain("月模板");
  });

  it("confirm 空内容 400;generate 非法 id 400", async () => {
    const conf = await confirmPOST(
      new Request("http://test/api/review/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: WEEK, content: "  " }),
      })
    );
    expect(conf.status).toBe(400);
    const gen = await generatePOST(
      new Request("http://test/api/review/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "2026-09-09" }),
      })
    );
    expect(gen.status).toBe(400);
  });
});

describe("formatReviewSuggestion", () => {
  it("Markdown:合法小节通过;未知标题/非列表行/超长/mock 文案拒绝", async () => {
    const { formatReviewSuggestion } = await import("@/lib/review/suggestion");
    expect(formatReviewSuggestion("### 成就卡建议\n- A\n- B", "复盘")).toBe("### 成就卡建议\n- A\n- B");
    expect(formatReviewSuggestion("### 别的\n- A", "复盘")).toBeNull();
    expect(formatReviewSuggestion("### 成就卡建议\n不是列表", "复盘")).toBeNull();
    expect(formatReviewSuggestion(`### 成就卡建议\n- ${"长".repeat(301)}`, "复盘")).toBeNull();
    expect(formatReviewSuggestion("### 成就卡建议\n- mock 回复: x", "复盘")).toBeNull();
    expect(formatReviewSuggestion("### 成就卡建议\n- A\n- B\n- C\n- D", "复盘")).toBeNull();
    expect(formatReviewSuggestion("", "复盘")).toBeNull();
  });

  it("legacy JSON 仍按原规则校验(存量建议与旧 prompt 兼容)", async () => {
    const { formatReviewSuggestion } = await import("@/lib/review/suggestion");
    expect(formatReviewSuggestion(JSON.stringify({ achievements: ["Ship"], plans: [] }), "复盘"))
      .toBe("### 成就卡建议\n- Ship");
    expect(formatReviewSuggestion("{oops", "复盘")).toBeNull();
  });
});

it("retains the ending and paragraph structure of diary prose for review voice", async () => {
  const prose = "开头".repeat(60) + "\n\n虽然反馈不多，但我觉得比之前两个节奏都好一些";
  await new DailyNotes(store()).appendNote(D1, prose);
  await rebuildIndex(store(), indexDb());
  const data = await gatherReviewData(store(), indexDb(), WEEK, TODAY);
  expect(data.notes[0].text).toContain("虽然反馈不多，但我觉得比之前两个节奏都好一些");
  expect(data.notes[0].text).toContain("\n\n");
});

it("explicitly supplies the whole template and prior prose to the next section", async () => {
  const requests: string[] = [];
  const spy = vi.spyOn(getGateway(), "chat").mockImplementation(async function* (_id, request) {
    requests.push(request);
    yield requests.length === 1 ? "剪完视频啦，节奏比之前更好" : "这周看书少了点";
  });
  try {
    const data = await gatherReviewData(store(), indexDb(), WEEK, TODAY);
    const template = "## 高光\n{{ai:挑高光}}\n## 总结\n{{ai:补充回顾}}\n## 手写\n{{manual:自己写}}";
    const gen = streamTemplate(store(), template, WEEK, data);
    let result = "";
    for (;;) { const step = await gen.next(); if (step.done) { result = step.value; break; } }
    expect(requests[0]).toContain("补充回顾");
    expect(requests[1]).toContain("剪完视频啦，节奏比之前更好");
    expect(result).toContain("> ✍️ 自己写");
  } finally { spy.mockRestore(); }
});

it("gives the review concrete plan titles and notes instead of only completion counts", async () => {
  await addTask({ id: "t_details1", title: "剪完视频", notes: "节奏比之前更好，周末再检查一下字幕", schedule: { precision: "day", start: D1, end: D1 }, state: "done" });
  const data = await gatherReviewData(store(), indexDb(), WEEK, TODAY);
  const context = renderDataContext(data);
  expect(context).toContain("剪完视频");
  expect(context).toContain("周末再检查一下字幕");
});

it("reuses the native conversation when regenerating the same draft", async () => {
  const sessions: string[] = [];
  const spy = vi.spyOn(getGateway(), "chat").mockImplementation(async function* (session) {
    sessions.push(session);
    yield "新的正文";
  });
  try {
    const data = await gatherReviewData(store(), indexDb(), WEEK, TODAY);
    const template = "{{ai:高光}}\n{{ai:总结}}";
    for (let i = 0; i < 2; i++) {
      for await (const chunk of streamTemplate(store(), template, WEEK, data)) void chunk;
    }
    expect(sessions[0]).toBe(sessions[1]);
    expect(sessions[2]).toBe(sessions[3]);
    expect(sessions[0]).toBe(sessions[2]);
  } finally { spy.mockRestore(); }
});

it("streams review chunks with an explicit completion event so a truncated response cannot look successful", async () => {
  const spy = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () { yield "本周的小事"; });
  try {
    const res = await generatePOST(new Request("http://test/api/review/generate", { method: "POST", headers: { accept: "text/event-stream" }, body: JSON.stringify({ id: WEEK }) }));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const wire = await res.text();
    expect(wire).toContain("event: chunk");
    expect(wire).toContain("event: done");
    expect(getDraft(appDb(), WEEK)?.content).toContain("本周的小事");
  } finally { spy.mockRestore(); }
});

it("shows 2026-11-W2 model text while the model is still generating and saves only the complete draft", async () => {
  const id = "2026-11-W2";
  await writeTemplate(store(), "week", "# {{id}}\n## 高光\n{{ai:总结}}");
  const release = Promise.withResolvers<void>();
  const modelWaiting = Promise.withResolvers<void>();
  const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
    yield "## 高";
    yield "光\n\n";
    yield "完成了初版。";
    modelWaiting.resolve();
    await release.promise;
    yield "也整理了反馈。";
  });
  try {
    const res = await generatePOST(new Request("http://test/api/review/generate", {
      method: "POST", headers: { accept: "text/event-stream" }, body: JSON.stringify({ id }),
    }));
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    const preview = (async () => {
      let wire = "";
      for (;;) {
        const step = await reader.read();
        if (step.done) return wire;
        wire += step.value;
        if (wire.includes("完成了初版。")) return wire;
      }
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Wait for both signals: the model reached its hold point and the HTTP
      // reader saw ordinary text. Setup performs real filesystem/SQLite I/O;
      // a sub-second wall-clock race measures the runner, not streaming.
      // Keep a finite deadlock guard, and never release the model before the
      // assertions. A buffered response cannot pass regardless of host speed.
      const first = await Promise.race([
        Promise.all([preview, modelWaiting.promise]).then(([wire]) => wire),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 10_000); }),
      ]);
      expect(first ?? "", "the first model delta must reach HTTP before the model is released").toContain("完成了初版。");
      expect(first).not.toContain('event: preview\ndata: "##');
      expect(getDraft(appDb(), id)).toBeNull();
    } finally {
      clearTimeout(timer);
      release.resolve();
      await preview;
      while (!(await reader.read()).done) { /* drain */ }
    }
    expect(getDraft(appDb(), id)?.content).toBe("# 2026-11-W2\n## 高光\n完成了初版。也整理了反馈。\n");
  } finally { release.resolve(); chat.mockRestore(); }
}, 20_000);

it("keeps valid sections when a rewrite still contains an unresolved diary date", async () => {
  const id = "2026-11-W2";
  await writeTemplate(store(), "week", "# {{id}}\n## 高光\n{{ai:高光}}\n## 总结\n{{ai:总结}}");
  let calls = 0;
  const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
    yield ++calls === 3 ? "整理了项目反馈。" : "今天做完了。\n\n读完一本书。";
  });
  try {
    const content = await generateReview(store(), indexDb(), appDb(), id, TODAY);
    expect(content).toContain("> ⚠️ 待核对：相对日期需要核对\n>\n> 今天做完了。");
    expect(content).toContain("读完一本书。");
    expect(content).toContain("整理了项目反馈。");
    expect(chat.mock.calls[1][1]).toContain("相对日期需要核对");
    expect(chat.mock.calls[1][1]).toContain("今天做完了。");
    expect(chat.mock.calls[1][1]).not.toContain("读完一本书。");
    expect(getDraft(appDb(), id)?.content).toBe(content);
    expect(calls).toBe(3);
  } finally { chat.mockRestore(); }
});

it("patches only flagged list items in place and marks a replacement that still needs review", async () => {
  const data = await gatherReviewData(store(), indexDb(), WEEK, TODAY);
  let calls = 0;
  const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
    yield ++calls === 1
      ? "1. 今天完成初版。\n2. 整理了原始反馈。\n3. 昨晚读完一本书。"
      : JSON.stringify(["1. 完成了初版。", "3. 昨晚读完一本书。"]);
  });
  try {
    const result = [];
    for await (const chunk of streamTemplate(store(), "{{ai:高光}}", WEEK, data)) result.push(chunk);
    expect(result.join("")).toBe("1. 完成了初版。\n2. 整理了原始反馈。\n\n> ⚠️ 待核对：相对日期需要核对\n>\n> 3. 昨晚读完一本书。");
    expect(chat.mock.calls[1][1]).not.toContain("整理了原始反馈。");
    expect(chat).toHaveBeenCalledTimes(2);
  } finally { chat.mockRestore(); }
});

it("sends a heartbeat while the model is silent", async () => {
  await writeTemplate(store(), "week", "# {{id}}\n{{ai:总结}}\n");
  const release = Promise.withResolvers<void>();
  const spy = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () { await release.promise; yield "完成"; });
  vi.useFakeTimers();
  try {
    const res = await generatePOST(new Request("http://test/api/review/generate", { method: "POST", headers: { accept: "text/event-stream" }, body: JSON.stringify({ id: WEEK }) }));
    const reader = res.body!.getReader();
    // The opening comment is flushed before gathering facts.
    expect(new TextDecoder().decode((await reader.read()).value)).toContain(": started");
    await reader.read();
    const next = reader.read();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(new TextDecoder().decode((await next).value)).toContain(": keep-alive");
    release.resolve();
    while (!(await reader.read()).done) { /* drain */ }
    expect(getDraft(appDb(), WEEK)?.content).toContain("完成");
  } finally { release.resolve(); spy.mockRestore(); vi.useRealTimers(); }
});

it("closes model iteration and avoids saving when the browser cancels generation", async () => {
  await writeTemplate(store(), "week", "# {{id}}\n{{ai:总结}}\n");
  const release = Promise.withResolvers<void>();
  let closed = false;
  const started = Promise.withResolvers<void>();
  const spy = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
    try { started.resolve(); await release.promise; yield "Late content"; } finally { closed = true; }
  });
  try {
    const res = await generatePOST(new Request("http://test/api/review/generate", { method: "POST", headers: { accept: "text/event-stream" }, body: JSON.stringify({ id: WEEK }) }));
    const reader = res.body!.getReader();
    await reader.read();
    await started.promise;
    await reader.cancel();
    release.resolve();
    await vi.waitFor(() => expect(closed).toBe(true));
    expect(getDraft(appDb(), WEEK)).toBeNull();
  } finally { release.resolve(); spy.mockRestore(); }
});
