import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  loggedIn: true,
  catalogOk: true,
  turnError: null as Error | null,
  deleted: [] as string[],
}));

vi.mock("@/auth", () => ({
  auth: async () => (state.loggedIn ? { user: { id: "me" } } : null),
}));

vi.mock("@/lib/agent/native", () => ({
  getNativeClient: () => ({
    health: async () =>
      state.catalogOk
        ? { ok: true, provider: "kimi", model: "k2", failures: [] }
        : { ok: false, failures: ["catalog unreachable"] },
    createSession: async () => "canary-session",
    async *runTurnStreaming() {
      if (state.turnError !== null) throw state.turnError;
      yield "ok";
    },
  }),
  deleteSessionById: async (sessionId: string) => {
    state.deleted.push(sessionId);
    return {};
  },
}));

import { GET } from "@/app/api/ai/health/route";

beforeEach(() => {
  state.loggedIn = true;
  state.catalogOk = true;
  state.turnError = null;
  state.deleted = [];
});

it("requires authentication", async () => {
  state.loggedIn = false;
  expect((await GET()).status).toBe(401);
});

it("catalog 不可路由 → 503,不试运行", async () => {
  state.catalogOk = false;
  const res = await GET();
  expect(res.status).toBe(503);
  const body = await res.json();
  expect(body.ok).toBe(false);
  expect(state.deleted).toEqual([]);
});

it("试运行有真实输出 → ok,临时会话被删除", async () => {
  const res = await GET();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ ok: true, provider: "kimi", model: "k2", failures: [] });
  expect(state.deleted).toEqual(["canary-session"]);
});

it("试运行失败(provider 配额耗尽/静默空转)→ 503 带失败明细,会话仍清理", async () => {
  state.turnError = new Error("turn 完成但无输出(模型未配置或 provider 静默失败)");
  const res = await GET();
  expect(res.status).toBe(503);
  const body = await res.json();
  expect(body.ok).toBe(false);
  expect(body.failures[0]).toContain("试运行失败");
  expect(body.failures[0]).toContain("无输出");
  expect(state.deleted).toEqual(["canary-session"]);
});
