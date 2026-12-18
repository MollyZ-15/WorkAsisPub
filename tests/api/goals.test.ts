import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { GET, POST, PUT } from "@/app/api/goals/route";
import { POST as checkIn } from "@/app/api/habits/route";
import { PATCH, DELETE } from "@/app/api/goals/[title]/route";
import { VaultStore } from "@/lib/vault/store";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { upsertHabitDef } from "@/lib/habits/definitions";
import { upsertQuantityDef } from "@/lib/quantities/definitions";

type GoalResp = {
  rel: string;
  year: number;
  title: string;
  icon?: string;
  category?: string;
  priority?: number;
  reward?: string;
  metric?: { source: string; target?: number };
  manualProgress?: number;
  progress: { value: number; current: number; target: number; note?: string };
};

let vaultDir: string;
let dataDir: string;

const today = dayjs().format("YYYY-MM-DD");
const year = dayjs().year();

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "goals-api-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "goals-api-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

function req(method: string, payload: unknown): Request {
  return new Request("http://test/api/goals", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

async function listGoals(): Promise<GoalResp[]> {
  const res = await GET(new Request("http://localhost/api/goals"));
  expect(res.status).toBe(200);
  return ((await res.json()) as { goals: GoalResp[] }).goals;
}

describe("/api/goals", () => {
  it.each(["green", "#eeddcc:#654321"])("round-trips icon tint %s without changing legacy goals", async iconTint => {
    expect((await POST(req("POST", { title: "Tinted", year, iconTint }))).status).toBe(200);
    expect(await listGoals()).toContainEqual(expect.objectContaining({ title: "Tinted", iconTint }));
    expect((await PUT(req("PUT", { title: "Tinted", year, iconTint: "#eef2ff:#123456" }))).status).toBe(200);
    expect(await listGoals()).toContainEqual(expect.objectContaining({ title: "Tinted", iconTint: "#eef2ff:#123456" }));
    const raw = await new VaultStore(vaultDir).readFile(`Personal/Goals/${year}/Tinted.md`);
    expect(parseFrontmatter(raw).data.iconTint).toBe("#eef2ff:#123456");
    expect((await PUT(req("PUT", { title: "Tinted", year, icon: "star" }))).status).toBe(200);
    expect(await listGoals()).toContainEqual(expect.objectContaining({ title: "Tinted", icon: "star", iconTint: "#eef2ff:#123456" }));
    expect((await POST(req("POST", { title: "Legacy", year }))).status).toBe(200);
    expect((await listGoals()).find(g => g.title === "Legacy")).not.toHaveProperty("iconTint");
  });

  it.each(["red", "#123456", "#fff:#000", "url(x)", 42, null])("rejects invalid iconTint %s on create and edit", async iconTint => {
    expect((await POST(req("POST", { title: "Invalid tint", year, iconTint }))).status).toBe(400);
    expect((await POST(req("POST", { title: "Existing", year }))).status).toBe(200);
    expect((await PUT(req("PUT", { title: "Existing", year, iconTint }))).status).toBe(400);
  });
  it("setup POST replays after response loss without reassigning a habit or rewriting a later goal edit", async () => {
    const store = new VaultStore(vaultDir);
    const habit = await upsertHabitDef(store, { name: "read" });
    const body = { title: "Setup", year, metric: { source: `habit:${habit.id}`, target: 10 }, setup: { operationId: crypto.randomUUID(), habit: { name: habit.id, conflict: "reject" } } };
    expect((await POST(req("POST", body))).status).toBe(200);
    await store.updateFrontmatter(`Personal/Goals/${year}/Setup.md`, d => { d.reward = "Later"; });
    expect((await POST(req("POST", body))).status).toBe(200);
    expect(parseFrontmatter(await store.readFile(`Personal/Goals/${year}/Setup.md`)).data.reward).toBe("Later");
  });
  it("POST creates v1 identity; PUT preserves it and unchanged unsupported metrics", async () => {
    const res = await POST(req("POST", { title: "Policy", year, metric: { source: "plans" } }));
    expect(res.status).toBe(200);
    const store = new VaultStore(vaultDir);
    const rel = `Personal/Goals/${year}/Policy.md`;
    const original = parseFrontmatter(await store.readFile(rel)).data;
    expect(original.taskbook_policy).toBe("v1");
    expect(original.taskbook_goal_id).toMatch(/^g_[A-Za-z0-9_-]{8}$/);
    await store.updateFrontmatter(rel, d => { d.metric = { source: "external:custom", target: 12 }; });
    expect((await PUT(req("PUT", { title: "Policy", year, reward: "Book", metric: { source: "external:custom", target: 12 } }))).status).toBe(200);
    const next = parseFrontmatter(await store.readFile(rel)).data;
    expect(next.taskbook_goal_id).toBe(original.taskbook_goal_id);
    expect(next.metric).toEqual({ source: "external:custom", target: 12 });
    expect((await PUT(req("PUT", { title: "Policy", year, metric: { source: "external:other" } }))).status).toBe(400);
  });

  it("rejects invalid new precision and impossible calendar periods", async () => {
    for (const fields of [
      { metric: { source: "habit:h_test0001", target: 1.5 } },
      { metric: { source: "quantity:q_test0001", target: 0.0001 } },
      { start: "2026-02-30" }, { start: "2026-10-01", end: "2026-09-01" },
    ]) expect((await POST(req("POST", { title: "Invalid", year, ...fields }))).status).toBe(400);
  });
  it("reports unsupported policies visibly without rewriting their files", async () => {
    const store = new VaultStore(vaultDir);
    const rel = `Personal/Goals/${year}/Future.md`;
    await store.updateText(rel, () => "---\ntaskbook_policy: v2\n---\nKeep\n");
    const before = await store.readFile(rel);
    const response = await GET(new Request("http://localhost/api/goals"));
    expect((await response.json()).parseErrors).toEqual([expect.objectContaining({ rel })]);
    expect(await store.readFile(rel)).toBe(before);
  });
  it("lifecycle preserves metadata, body and real habit history", async () => {
    const title = "Read";
    const habit = await upsertHabitDef(new VaultStore(vaultDir), { name: "read" });
    expect((await POST(req("POST", {
      title, year, reward: "book", priority: 2,
      metric: { source: `habit:${habit.id}`, target: 12 },
    }))).status).toBe(200);
    expect((await checkIn(new Request("http://test/api/habits", {
      method: "POST", body: JSON.stringify({ name: habit.id, date: today }),
      headers: { "Content-Type": "application/json" },
    }))).status).toBe(200);

    const store = new VaultStore(vaultDir);
    const rel = `Personal/Goals/${year}/${title}.md`;
    await store.updateFrontmatter(rel, (data) => {
      data.quota_overrides = { [`${year}-09`]: 8 };
      data.custom = { nested: ["keep", "me"] };
    });
    await store.updateText(rel, (raw) => raw + "\n# Motivation\nKeep [[links]].  \n");
    const original = parseFrontmatter(await store.readFile(rel));
    const historyRel = `Daily/${today.slice(0, 4)}/${today.slice(5, 7)}/${today}.md`;
    const history = await store.readFile(historyRel);
    expect(history).not.toBe("");
    const context = { params: Promise.resolve({ title }) };
    const url = `http://test/api/goals/${title}?year=${year}`;
    for (const status of ["archived", "active"]) {
      const response = await PATCH(new Request(url, {
        method: "PATCH", body: JSON.stringify({ status }),
      }), context);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(parseFrontmatter(await store.readFile(rel))).toEqual({
        data: { ...original.data, status }, body: original.body,
      });
      expect(await store.readFile(historyRel)).toBe(history);
    }
    expect((await listGoals())[0].progress.current).toBe(1);
    expect((await DELETE(new Request(url, { method: "DELETE" }), context)).status).toBe(200);
    expect(await listGoals()).toEqual([]);
    expect(await store.readFile(historyRel)).toBe(history);
    // Recreating the goal derives the same progress from the retained history.
    expect((await POST(req("POST", {
      title, year, metric: { source: `habit:${habit.id}`, target: 12 },
    }))).status).toBe(200);
    expect((await listGoals())[0].progress.current).toBe(1);
  });

  it("concurrent lifecycle requests do not resurrect a deleted goal", async () => {
    await POST(req("POST", { title: "Read", year }));
    const url = `http://test/api/goals/Read?year=${year}`;
    const context = { params: Promise.resolve({ title: "Read" }) };
    const [removed, updated] = await Promise.all([
      DELETE(new Request(url, { method: "DELETE" }), context),
      PATCH(new Request(url, { method: "PATCH", body: '{"status":"active"}' }), context),
    ]);
    expect(removed.status).toBe(200);
    expect(updated.status).toBe(404);
    expect(await listGoals()).toEqual([]);
  });

  it("POST 新建目标,GET 返回实时进度", async () => {
    const habit = await upsertHabitDef(new VaultStore(vaultDir), { name: "运动" });
    const res = await POST(
      req("POST", {
        title: "运动120次",
        category: "自我提升",
        icon: "dumbbell",
        priority: 2,
        reward: "买新鞋",
        metric: { source: `habit:${habit.id}`, target: 120 },
      })
    );
    expect(res.status).toBe(200);

    const goals = await listGoals();
    expect(goals).toHaveLength(1);
    const g = goals[0];
    expect(g).toMatchObject({
      title: "运动120次",
      year,
      category: "自我提升",
      priority: 2,
      reward: "买新鞋",
      metric: { source: `habit:${habit.id}`, target: dayjs(`${year}-12-31`).diff(dayjs(`${year}-01-01`), "day") + 1 },
    });
    expect(g.progress).toMatchObject({ current: 0, target: dayjs(`${year}-12-31`).diff(dayjs(`${year}-01-01`), "day") + 1, value: 0 });
  });

  it("POST 同年同名目标拒绝重复", async () => {
    await POST(req("POST", { title: "读书", metric: { source: "library", target: 12 } }));
    const dup = await POST(
      req("POST", { title: "读书", metric: { source: "library", target: 12 } })
    );
    expect(dup.status).toBe(400);
  });

  it("PUT 编辑只改传入字段,正文手写内容不丢", async () => {
    await POST(req("POST", { title: "学AI", metric: { source: "manual" } }));
    const rel = `Personal/Goals/${year}/学AI.md`;
    // 模拟 Obsidian 手写正文
    const file = path.join(vaultDir, rel);
    await (await import("node:fs/promises")).appendFile(file, "\n手写动机:转岗\n");

    const res = await PUT(
      req("PUT", { title: "学AI", category: "自我提升", metric: { source: "manual" }, progress: 40 })
    );
    expect(res.status).toBe(200);

    const content = await readFile(file, "utf8");
    expect(content).toContain("手写动机:转岗");
    const g = (await listGoals())[0];
    expect(g.category).toBe("自我提升");
    expect(g.manualProgress).toBe(40);
    expect(g.progress.value).toBeCloseTo(0.4);
  });

  it("PUT 不存在的目标返回 400", async () => {
    const res = await PUT(req("PUT", { title: "不存在", metric: { source: "manual" } }));
    expect(res.status).toBe(400);
  });

  it("非法 metric / 非法日期返回 400", async () => {
    expect(
      (await POST(req("POST", { title: "x", metric: { source: "hack" } }))).status
    ).toBe(400);
    expect(
      (await POST(req("POST", { title: "x", start: "2026/01/01" }))).status
    ).toBe(400);
    expect((await POST(req("POST", { title: "a/b" }))).status).toBe(400);
  });

  it("accepts event metrics but rejects removed multi-quantity and mixed-kind metrics", async () => {
    const store = new VaultStore(vaultDir);
    const personal = await upsertQuantityDef(store, { name: "个人" });
    const shared = await upsertQuantityDef(store, { name: "公共" });
    expect((await POST(req("POST", { title: "旅行", metric: { source: "event:travel" } }))).status).toBe(200);
    expect(
      (await POST(req("POST", { title: "攒钱", metric: { source: `quantity:${personal.id} + quantity:${shared.id}`, target: 120000 } }))).status
    ).toBe(409);
    expect(
      (await POST(req("POST", { title: "混搭", metric: { source: "habit:h_test0001 + quantity:q_test0001" } }))).status
    ).toBe(400);
  });

  it("sources 写入 / 回读 / 清除;非法项 400", async () => {
    const store = new VaultStore(vaultDir);
    const reading = await upsertHabitDef(store, { name: "阅读" });
    const meditation = await upsertHabitDef(store, { name: "冥想" });
    await POST(
      req("POST", { title: "组合", metric: { source: `habit:${reading.id}`, target: 10 }, sources: [`habit:${meditation.id}`, "event:travel"] })
    );
    let g = (await listGoals())[0] as GoalResp & { sources?: string[] };
    expect(g.sources).toEqual([`habit:${meditation.id}`, "event:travel"]);
    const fm = parseFrontmatter(await new VaultStore(vaultDir).readFile(g.rel)).data;
    expect(fm.sources).toEqual([`habit:${meditation.id}`, "event:travel"]);

    expect(
      (await PUT(req("PUT", { title: "组合", metric: { source: `habit:${reading.id}`, target: 10 }, sources: ["plans"] }))).status
    ).toBe(400);

    expect(
      (await PUT(req("PUT", { title: "组合", metric: { source: `habit:${reading.id}`, target: 10 }, sources: [] }))).status
    ).toBe(200);
    g = (await listGoals())[0] as GoalResp & { sources?: string[] };
    expect(g.sources).toBeUndefined();
  });

  it("habit 来源:打卡后目标进度实时反映", async () => {
    const habit = await upsertHabitDef(new VaultStore(vaultDir), { name: "运动" });
    await POST(
      req("POST", { title: "运动120次", metric: { source: `habit:${habit.id}`, target: 120 } })
    );
    const res = await checkIn(
      new Request("http://test/api/habits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: habit.id, date: today }),
      })
    );
    expect(res.status).toBe(200);

    const g = (await listGoals())[0];
    expect(g.progress).toMatchObject({ current: 1, target: dayjs(`${year}-12-31`).diff(dayjs(`${year}-01-01`), "day") + 1 });
  });
});
