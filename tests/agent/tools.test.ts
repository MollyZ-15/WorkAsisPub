import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { agentTools, parseDateHint, runAgentTool } from "@/lib/agent/tools";
import {
  GET as listInternalTools,
  POST as invokeTool,
} from "@/app/api/internal/agent-tools/route";
import { setAiEnabled } from "@/lib/settings/ai";
import { beginVaultSwitch, finishVaultSwitch, acquireAiExecution, bindAiSession, releaseAiExecution } from "@/lib/agent/vault-context";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes, dailyRel } from "@/lib/vault/daily";
import { createGoal, upsertGoal } from "@/lib/goals/goals";
import { readTaskbook, mutateTaskbook } from "@/lib/taskbook/store";
import { openCaldavDb, upsertMapping } from "@/lib/caldav/mapping";
import { applyFact } from "@/lib/vault/intake";

let vaultDir: string;
let dataDir: string;

const TODAY = "2026-09-09"; // 周三
const WEEK = "2026-09-W2";
const MONTH = "2026-09";

const HABIT_EARLY = "h_zaoqi001"; // 早起
const HABIT_WORDS = "h_beidan01"; // 背单词
const QUANTITY_WORDS = "q_yasi0001"; // 雅思单词
const QUANTITY_PAGES = "q_pages001"; // pages

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-09T20:00:00"));
  vaultDir = await mkdtemp(path.join(tmpdir(), "tools-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "tools-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  process.env.APP_DB_PATH = path.join(dataDir, "app.db");
  process.env.DSH_INTERNAL_SECRET = "test-internal-secret";
  setAiEnabled(process.env.APP_DB_PATH, true);
  const owner = beginVaultSwitch(process.env.APP_DB_PATH);
  finishVaultSwitch(process.env.APP_DB_PATH, vaultDir, { ready: true, error: null }, owner);
  const lease = acquireAiExecution(process.env.APP_DB_PATH);
  bindAiSession(process.env.APP_DB_PATH, lease, "test-session");
  releaseAiExecution(process.env.APP_DB_PATH, lease);
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/habits.json"),
    JSON.stringify({
      habits: [
        { id: HABIT_EARLY, name: "早起", icon: "sun", freq: "daily" },
        { id: HABIT_WORDS, name: "背单词", freq: "daily", quantity: QUANTITY_WORDS },
      ],
    })
  );
  await writeFile(
    path.join(vaultDir, "Personal/quantities.json"),
    JSON.stringify({
      quantities: [
        { id: QUANTITY_WORDS, name: "雅思单词" },
        { id: QUANTITY_PAGES, name: "pages" },
      ],
    })
  );
});

afterEach(async () => {
  vi.useRealTimers();
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.APP_DB_PATH;
  delete process.env.DSH_INTERNAL_SECRET;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

describe("parseDateHint", () => {
  it("识别中文相对日期", () => {
    expect(parseDateHint("拿快递", TODAY)).toBeNull();
    expect(parseDateHint("今晚健身", TODAY)).toBe(TODAY);
    expect(parseDateHint("明晚拿快递", TODAY)).toBe("2026-09-10");
    expect(parseDateHint("后天交稿", TODAY)).toBe("2026-09-11");
    expect(parseDateHint("大后天聚餐", TODAY)).toBe("2026-09-12");
    expect(parseDateHint("昨天跑步", TODAY)).toBe("2026-09-08");
  });
  it("识别周X/星期X(本周未过取本周,已过取下周)", () => {
    expect(parseDateHint("周五交周报", TODAY)).toBe("2026-09-11"); // 本周五
    expect(parseDateHint("周一例会", TODAY)).toBe("2026-09-14"); // 下周一
    expect(parseDateHint("周三复盘", TODAY)).toBe(TODAY); // 今天即周三
  });
  it("识别显式日期", () => {
    expect(parseDateHint("2026-10-01 出行", TODAY)).toBe("2026-10-01");
    expect(parseDateHint("10月1日出行", TODAY)).toBe("2026-10-01");
    expect(parseDateHint("10/1 出行", TODAY)).toBe("2026-10-01");
  });
});

describe("agentTools", () => {
  it("creates quantity root tasks with explicit zero and rejects missing amounts and cancellation", async () => {
    const store = new VaultStore(vaultDir);
    await createGoal(store, { title: "Distance", year: 2026, status: "active", metric: { source: "quantity:new", target: 10 }, quantity: { unit: "km" } });
    await expect(runAgentTool("add_plan_item", { id: TODAY, content: "Missing", goal: "Distance" })).rejects.toThrow(/amount/);
    await runAgentTool("add_plan_item", { id: TODAY, content: "Walk", goal: "Distance", amount: 0 });
    expect((await readTaskbook(store)).document.plans[0].amount).toBe(0);
    await expect(runAgentTool("toggle_plan_item", { id: TODAY, content: "Walk", state: "cancelled" })).rejects.toThrow();
    await runAgentTool("toggle_plan_item", { id: TODAY, content: "Walk", state: "done" });
    await runAgentTool("toggle_plan_item", { id: TODAY, content: "Walk", state: "todo" });
    expect((await readTaskbook(store)).document.plans[0].completedAt).toBeUndefined();
  });
  it("preserves a completed parent's original instant across an unrelated agent write", async () => {
    const store = new VaultStore(vaultDir);
    const completedAt = "2026-09-01T12:00:00Z";
    const base = { goal: null, notes: "", schedule: { precision: "none" as const } };
    await store.updateText("Personal/taskbook.json", () => JSON.stringify({ version: 1, order: { categories: [], goals: {} }, receipts: {}, plans: [
      { ...base, id: "parent", parentId: null, title: "Parent", state: "done", completedAt },
      { ...base, id: "leaf", parentId: "parent", title: "Leaf", state: "done", completedAt },
      { ...base, id: "event", parentId: "parent", title: "Event", state: "todo", origin: "apple" },
    ] }));
    const db = openCaldavDb(process.env.APP_DB_PATH!);
    upsertMapping(db, { planId: "event", collectionUrl: "https://example.test/", objectHref: "https://example.test/event.ics", uid: "event", etag: "e1", direction: "pulled", kind: "event", snapshotHash: "h", recurrenceId: null });
    db.close();
    await runAgentTool("add_plan_item", { id: TODAY, content: "Unrelated" });
    const afterAgent = await readTaskbook(store);
    const afterHttp = await mutateTaskbook(store, { operationId: "http", expectedEtag: afterAgent.etag, command: { kind: "state", id: "leaf", state: "done" } }, "2026-09-12T12:00:00Z", new Set(["event"]));
    expect(afterAgent.document.plans[0]).toMatchObject({ state: "done", completedAt });
    expect(afterHttp.document.plans[0]).toMatchObject({ state: "done", completedAt });
  });
  it("cannot cancel a health-managed completion through the agent", async () => {
    await applyFact(new VaultStore(vaultDir), process.env.DATABASE_PATH!, { kind: "habit", id: HABIT_EARLY, date: TODAY, done: true, source: "health" });
    await expect(runAgentTool("uncheck_habit", { habit: HABIT_EARLY, date: TODAY })).rejects.toThrow(/不可手动取消/);
  });
  it("passes stable operation receipts and expected values into intake", async () => {
    const args = { name: QUANTITY_PAGES, value: 3, date: TODAY, operationId: "agent-pages", expected: 0 };
    await runAgentTool("add_quantity", args);
    expect(await runAgentTool("add_quantity", args)).toMatchObject({ total: 3 });
    await expect(runAgentTool("add_quantity", { ...args, operationId: "next-pages" })).rejects.toThrow(/changed/i);
    await runAgentTool("check_habit", { habit: HABIT_EARLY, date: TODAY, operationId: "check" });
    await expect(runAgentTool("uncheck_habit", { habit: HABIT_EARLY, date: TODAY, expected: false })).rejects.toThrow(/changed/i);
  });
  it("rejects a callback when the selected vault differs from the admitted context", async () => {
    process.env.VAULT_PATH = dataDir;
    const response = await invokeTool(new Request("http://localhost/api/internal/agent-tools", {
      method: "POST",
      headers: { "content-type": "application/json", "x-dsh-internal": "test-internal-secret" },
      body: JSON.stringify({ name: "query_stats", args: {}, sessionId: "test-session" }),
    }));
    expect(response.status).toBe(409);
  });
  it("check_habit / uncheck_habit 写当天 frontmatter 并重建索引", async () => {
    const r1 = (await runAgentTool("check_habit", {
      habit: HABIT_EARLY,
      date: TODAY,
      note: "6:30",
    })) as { ok: boolean };
    expect(r1.ok).toBe(true);
    const day = await new DailyNotes(new VaultStore(vaultDir)).readDay(TODAY);
    expect(day.habits[HABIT_EARLY]).toBe(true);
    const raw = await readFile(path.join(vaultDir, dailyRel(TODAY)), "utf8");
    expect(raw).toContain("6:30");

    const r2 = (await runAgentTool("uncheck_habit", {
      habit: HABIT_EARLY,
      date: TODAY,
    })) as { ok: boolean; done: boolean };
    expect(r2.done).toBe(false);
    const day2 = await new DailyNotes(new VaultStore(vaultDir)).readDay(TODAY);
    expect(day2.habits[HABIT_EARLY]).toBe(false);
  });

  it("add_quantity 累加并给关联习惯自动打卡", async () => {
    const r = (await runAgentTool("add_quantity", {
      name: QUANTITY_WORDS,
      value: 80,
      date: TODAY,
    })) as { total: number; checkedHabits: string[] };
    expect(r.total).toBe(80);
    expect(r.checkedHabits).toEqual([HABIT_WORDS]);
    const raw = await readFile(path.join(vaultDir, dailyRel(TODAY)), "utf8");
    expect(raw).toContain(QUANTITY_WORDS);

    const r2 = (await runAgentTool("add_quantity", {
      name: QUANTITY_WORDS,
      value: 20,
      date: TODAY,
    })) as { total: number };
    expect(r2.total).toBe(100); // 累加
  });

  it("add_plan_item / toggle_plan_item 走 taskbook(create/state 命令)", async () => {
    await upsertGoal(new VaultStore(vaultDir), { year: 2026, title: "健康", status: "active" });
    await runAgentTool("add_plan_item", {
      id: TODAY,
      content: "跑步 5km",
      goal: "健康",
    });
    const store = new VaultStore(vaultDir);
    const snap = await readTaskbook(store);
    const plan = snap.document.plans.find((p) => p.title === "跑步 5km")!;
    expect(plan.goal?.rel).toBe("Personal/Goals/2026/健康.md");
    expect(plan.schedule).toEqual({ precision: "day", start: TODAY, end: TODAY });
    expect(plan.state).toBe("todo");

    await runAgentTool("toggle_plan_item", {
      id: TODAY,
      content: "跑步 5km",
      state: "done",
    });
    expect(
      (await readTaskbook(store)).document.plans.find((p) => p.title === "跑步 5km")?.state
    ).toBe("done");
  });

  it("quick_add_inbox 解析自然语言日期并带 @日期 标记(进冒险池)", async () => {
    const r = (await runAgentTool("quick_add_inbox", {
      text: "明晚拿快递",
    })) as { content: string; date: string | null };
    expect(r.date).not.toBeNull();
    expect(r.content).toBe(`明晚拿快递 @${r.date}`);
    const store = new VaultStore(vaultDir);
    const snap = await readTaskbook(store);
    const plan = snap.document.plans.find((p) => p.title === "明晚拿快递")!;
    expect(plan.inPool).toBe(true);
    expect(plan.notes).toBe(`@${r.date}`);
    expect(plan.schedule).toEqual({ precision: "none" });
  });

  it("move_item_to_day 把冒险池条目领取到指定日", async () => {
    await runAgentTool("quick_add_inbox", { text: "拿快递" });
    const r = (await runAgentTool("move_item_to_day", {
      fromId: "inbox",
      toDate: TODAY,
      content: "拿快递",
    })) as { ok: boolean };
    expect(r.ok).toBe(true);
    const store = new VaultStore(vaultDir);
    const plan = (await readTaskbook(store)).document.plans.find((p) => p.title === "拿快递")!;
    expect(plan.inPool).toBeUndefined();
    expect(plan.schedule).toEqual({ precision: "day", start: TODAY, end: TODAY });
  });

  it("append_note 追加生活小记", async () => {
    await runAgentTool("append_note", { text: "今天天气不错", date: TODAY });
    const day = await new DailyNotes(new VaultStore(vaultDir)).readDay(TODAY);
    expect(day.notes).toContain("今天天气不错");
  });

  it("query_stats 指定习惯返回统计,缺省返回今日总览", async () => {
    await runAgentTool("check_habit", { habit: HABIT_EARLY, date: TODAY });
    const one = (await runAgentTool("query_stats", {
      habit: HABIT_EARLY,
      range: "month",
    })) as { rate: number; yearCount: number };
    expect(one.yearCount).toBe(1);
    const all = (await runAgentTool("query_stats", {})) as {
      habits: Array<{ id: string; name: string; doneToday: boolean }>;
    };
    const early = all.habits.find((h) => h.id === HABIT_EARLY);
    expect(early?.name).toBe("早起");
    expect(early?.doneToday).toBe(true);
  });

  it("未知工具抛错;缺必填参数抛错", async () => {
    await expect(runAgentTool("nope", {})).rejects.toThrow("未知工具");
    await expect(runAgentTool("check_habit", {})).rejects.toThrow("habit");
  });
});

describe("agentTools 注册形状", () => {
  it("11 个工具均带 name/description/parameters", () => {
    const tools = agentTools();
    expect(tools.map((t) => t.name)).toEqual([
      "check_habit",
      "uncheck_habit",
      "add_quantity",
      "add_plan_item",
      "toggle_plan_item",
      "quick_add_inbox",
      "move_item_to_day",
      "append_note",
      "add_travel_visit",
      "query_travel",
      "remove_travel_visit",
      "query_stats",
    ]);
    for (const t of tools) {
      expect(t.description).not.toBe("");
      expect(t.parameters).toMatchObject({ type: "object" });
    }
  });
});

describe("/api/internal/agent-tools", () => {
  const authed = {
    "Content-Type": "application/json",
    "x-dsh-internal": "test-internal-secret",
  };

  it("无/错内部凭据一律 401", async () => {
    const noHeader = await invokeTool(
      new Request("http://test/api/internal/agent-tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "check_habit", args: { habit: HABIT_EARLY } }),
      })
    );
    expect(noHeader.status).toBe(401);
    const wrong = await invokeTool(
      new Request("http://test/api/internal/agent-tools", {
        method: "POST",
        headers: { ...authed, "x-dsh-internal": "nope" },
        body: JSON.stringify({ name: "check_habit", args: { habit: HABIT_EARLY } }),
      })
    );
    expect(wrong.status).toBe(401);
  });

  it("GET 返回工具清单(只有描述,不带 run)", async () => {
    const res = await listInternalTools(
      new Request("http://test/api/internal/agent-tools", { headers: authed })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tools: Array<{ name: string; parameters: unknown }> };
    expect(body.tools.map((t) => t.name)).toContain("check_habit");
    expect(body.tools.map((t) => t.name)).toContain("query_stats");
  });

  it("按名执行工具并返回结果", async () => {
    const res = await invokeTool(
      new Request("http://test/api/internal/agent-tools", {
        method: "POST",
        headers: authed,
        body: JSON.stringify({
          name: "check_habit",
          sessionId: "test-session",
          args: { habit: HABIT_EARLY, date: TODAY },
        }),
      })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; result: { done: boolean } };
    expect(body.result.done).toBe(true);
  });

  it("全局开关关闭时执行被拦截(403),清单仍可读", async () => {
    setAiEnabled(process.env.APP_DB_PATH!, false);
    const res = await invokeTool(
      new Request("http://test/api/internal/agent-tools", {
        method: "POST",
        headers: authed,
        body: JSON.stringify({ name: "check_habit", args: { habit: HABIT_EARLY } }),
      })
    );
    expect(res.status).toBe(403);
    const list = await listInternalTools(
      new Request("http://test/api/internal/agent-tools", { headers: authed })
    );
    expect(list.status).toBe(200);
  });

  it("未知工具返回 ok:false;非法请求体 400", async () => {
    const unknown = await invokeTool(
      new Request("http://test/api/internal/agent-tools", {
        method: "POST",
        headers: authed,
        body: JSON.stringify({ name: "nope", args: {}, sessionId: "test-session" }),
      })
    );
    expect(unknown.status).toBe(200);
    expect(((await unknown.json()) as { ok: boolean }).ok).toBe(false);
    const bad = await invokeTool(
      new Request("http://test/api/internal/agent-tools", {
        method: "POST",
        headers: authed,
        body: "not json",
      })
    );
    expect(bad.status).toBe(400);
  });
});
