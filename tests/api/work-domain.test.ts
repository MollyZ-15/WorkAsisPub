import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET as goalsGET, POST as goalsPOST } from "@/app/api/goals/route";
import { GET as taskbookGET, POST as taskbookPOST } from "@/app/api/taskbook/route";
import { vi } from "vitest";

const session = vi.hoisted(() => ({ authenticated: true }));
vi.mock("@/auth", () => ({
  auth: async () => (session.authenticated ? { user: { id: "owner" } } : null),
}));

let vaultDir: string;
let dataDir: string;
const year = new Date().getFullYear();

beforeEach(async () => {
  session.authenticated = true;
  vaultDir = await mkdtemp(path.join(tmpdir(), "work-domain-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "work-domain-data-"));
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

const goalsReq = (method: string, payload: unknown, domain = "work") =>
  new Request(`http://test/api/goals?domain=${domain}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

async function createGoal(title: string, extra: Record<string, unknown> = {}, domain = "work") {
  const res = await goalsPOST(goalsReq("POST", { title, year, ...extra }, domain));
  return res;
}

async function listGoalTitles(domain: string): Promise<string[]> {
  const res = await goalsGET(new Request(`http://test/api/goals?domain=${domain}`));
  expect(res.status).toBe(200);
  const body = (await res.json()) as { goals: Array<{ title: string }> };
  return body.goals.map((g) => g.title);
}

describe("work 域目标", () => {
  it("work 与 life 目标列表互相隔离", async () => {
    expect((await createGoal("生活目标", {}, "life")).status).toBe(200);
    expect((await createGoal("工作目标")).status).toBe(200);
    expect(await listGoalTitles("life")).toEqual(["生活目标"]);
    expect(await listGoalTitles("work")).toEqual(["工作目标"]);
  });

  it("work 域拒绝习惯/数量/图书馆来源与贡献来源", async () => {
    for (const [label, extra] of [
      ["habit 来源", { metric: { source: "habit:h_x", target: 1 } }],
      ["library 来源", { metric: { source: "library", target: 1 } }],
      ["fire 来源", { metric: { source: "fire:新增投入", target: 1 } }],
      ["数量配置", { quantity: { unit: "个" } }],
      ["贡献来源", { sources: ["event:评审"] }],
    ] as const) {
      const res = await createGoal(`非法${label}`, extra);
      expect(res.status, label).toBe(400);
    }
    expect((await createGoal("计划勾选目标", { metric: { source: "plans" } })).status).toBe(200);
    expect((await createGoal("手动目标", { metric: { source: "manual" } })).status).toBe(200);
    expect((await createGoal("无指标目标")).status).toBe(200);
  });

  it("非法 domain 与 all 一律 400", async () => {
    expect((await goalsGET(new Request("http://test/api/goals?domain=nope"))).status).toBe(400);
    expect((await goalsGET(new Request("http://test/api/goals?domain=all"))).status).toBe(400);
    expect((await taskbookGET(new Request("http://test/api/taskbook?domain=all"))).status).toBe(400);
  });
});

describe("work 域任务书", () => {
  async function createWorkGoalWithId(title: string) {
    expect((await createGoal(title, { metric: { source: "plans" } })).status).toBe(200);
    const res = await goalsGET(new Request("http://test/api/goals?domain=work"));
    const goal = ((await res.json()) as { goals: Array<{ rel: string; taskbookGoalId: string; title: string }> }).goals.find((g) => g.title === title)!;
    return { rel: goal.rel, id: goal.taskbookGoalId };
  }

  async function taskbookSnapshot(domain: string) {
    const res = await taskbookGET(new Request(`http://test/api/taskbook?domain=${domain}`));
    expect(res.status).toBe(200);
    return (await res.json()) as { document: { plans: Array<{ id: string }> }; etag: string; appleSynced: string[] };
  }

  it("work 任务书独立 store,不带 caldav 字段,与 life 互不可见", async () => {
    const goal = await createWorkGoalWithId("韧性看网");
    const lifeBefore = await taskbookSnapshot("life");
    const workBefore = await taskbookSnapshot("work");
    const plan = {
      id: "t_work0001",
      goal,
      parentId: null,
      title: "出 POC",
      notes: "",
      schedule: { precision: "day", start: "2026-10-10", end: "2026-10-10" },
      state: "todo",
    };
    const res = await taskbookPOST(new Request("http://test/api/taskbook?domain=work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operationId: crypto.randomUUID(), expectedEtag: workBefore.etag, command: { kind: "create", plan } }),
    }));
    expect(res.status).toBe(200);
    const workAfter = await taskbookSnapshot("work");
    expect(workAfter.document.plans.map((p) => p.id)).toEqual(["t_work0001"]);
    expect(workAfter.appleSynced).toEqual([]);
    // life 侧未被触碰
    const lifeAfter = await taskbookSnapshot("life");
    expect(lifeAfter.etag).toBe(lifeBefore.etag);
  });

  it("work 域任务书拒绝引用 life 目标", async () => {
    expect((await createGoal("生活侧", {}, "life")).status).toBe(200);
    const workBefore = await taskbookSnapshot("work");
    const plan = {
      id: "t_work0002",
      goal: { rel: `Personal/Goals/${year}/生活侧.md` },
      parentId: null,
      title: "跨域任务",
      notes: "",
      schedule: { precision: "none" },
      state: "todo",
    };
    const res = await taskbookPOST(new Request("http://test/api/taskbook?domain=work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operationId: crypto.randomUUID(), expectedEtag: workBefore.etag, command: { kind: "create", plan } }),
    }));
    expect(res.status).toBe(422);
  });
});
