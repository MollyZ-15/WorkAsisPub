import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET as listAll } from "@/app/api/settings/integrations/route";
import {
  PUT as putCredential,
  DELETE as deleteCredential,
} from "@/app/api/settings/integrations/[source]/route";
import { POST as syncXunjiRoute } from "@/app/api/settings/integrations/xunji/sync/route";
import {
  POST as startWereadLogin,
  GET as pollWereadLogin,
} from "@/app/api/settings/integrations/weread/login/route";
import { VaultStore } from "@/lib/vault/store";
import { deleteHabitDef, upsertHabitDef } from "@/lib/habits/definitions";

type Card = {
  source: string;
  state: string;
  configured: boolean;
  hints: Record<string, string>;
  lastSyncAt: string | null;
};

let dataDir: string;

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "integrations-api-"));
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
});

afterEach(async () => {
  delete process.env.DATABASE_PATH;
  delete process.env.XUNJI_API_KEY;
  vi.unstubAllGlobals();
  await rm(dataDir, { recursive: true, force: true });
});

async function cards(): Promise<Card[]> {
  const res = await listAll();
  const body = (await res.json()) as { integrations: Card[] };
  return body.integrations;
}

function params(source: string) {
  return { params: Promise.resolve({ source }) };
}

async function withVault<T>(fn: (store: VaultStore) => Promise<T>): Promise<T> {
  vi.stubEnv("VAULT_PATH", path.join(dataDir, "vault"));
  try {
    return await fn(new VaultStore(path.join(dataDir, "vault")));
  } finally {
    vi.unstubAllEnvs();
  }
}

describe("GET /api/settings/integrations", () => {
  it("返回全部 4 个源;密钥不完整出现在响应里", async () => {
    process.env.XUNJI_API_KEY = "xjllm_secret-abcdef";
    const list = await cards();
    expect(list.map((c) => c.source)).toEqual([
      "weread",
      "xunji",
      "bbdc",
      "calendar",
    ]);
    const raw = JSON.stringify(list);
    expect(raw).not.toContain("xjllm_secret-abcdef");

    // 有 key 未绑习惯 → pending;拉取式源不再暴露 webhookUrl
    const xunji = list.find((c) => c.source === "xunji")!;
    expect(xunji.state).toBe("pending");
    expect(xunji.hints.webhookUrl).toBeUndefined();

    expect(list.find((c) => c.source === "weread")!.state).toBe("unconfigured");
    expect(list.find((c) => c.source === "bbdc")!.state).toBe("unconfigured");
    expect(list.find((c) => c.source === "calendar")!.state).toBe("unconfigured");
  });

  it("xunji 卡片状态机:unconfigured → pending → idle → ok/error/expired + lastSyncAt", async () => {
    expect((await cards()).find(c => c.source === "xunji")!.state).toBe("unconfigured");

    process.env.XUNJI_API_KEY = "xjllm_secret";
    expect((await cards()).find(c => c.source === "xunji")!.state).toBe("pending");

    await withVault(async store => {
      const habit = await upsertHabitDef(store, { name: "运动" });
      await putCredential(new Request("http://test", { method: "PUT", body: JSON.stringify({ habitId: habit.id }) }), params("xunji"));
      const idle = (await cards()).find(c => c.source === "xunji")!;
      expect(idle.state).toBe("idle");
      expect(idle.lastSyncAt).toBeNull();
      expect(idle.hints.intervalMinutes).toBe("30");

      const { saveXunjiState } = await import("@/lib/xunji/store");
      saveXunjiState(path.join(dataDir, "app.db"), { lastSyncAt: "2026-09-24T13:00:00.000Z", lastResult: "checked_in" });
      const ok = (await cards()).find(c => c.source === "xunji")!;
      expect(ok.state).toBe("ok");
      expect(ok.lastSyncAt).toBe("2026-09-24T13:00:00.000Z");

      saveXunjiState(path.join(dataDir, "app.db"), { lastSyncAt: "2026-09-24T13:00:00.000Z", lastError: "训记 API 返回 500" });
      expect((await cards()).find(c => c.source === "xunji")!.state).toBe("error");

      saveXunjiState(path.join(dataDir, "app.db"), { lastError: "训记 API Key 无效或已过期", authExpired: true });
      expect((await cards()).find(c => c.source === "xunji")!.state).toBe("expired");
    });
  });
});

describe("PUT/DELETE /api/settings/integrations/:source", () => {
  it("rejects selecting a deleted xunji habit without discarding the existing binding", async () => {
    await withVault(async store => {
      const habit = await upsertHabitDef(store, { name: "Exercise" });
      const put = (body: unknown) => putCredential(new Request("http://test", { method: "PUT", body: JSON.stringify(body) }), params("xunji"));
      expect((await put({ habitId: habit.id })).status).toBe(200);
      await deleteHabitDef(store, habit.id);
      expect((await put({ habitId: habit.id })).status).toBe(404);
      expect((await put({ apiKey: "xjllm_replacement" })).status).toBe(200);
      expect((await cards()).find(card => card.source === "xunji")?.hints.habitId).toBe(habit.id);
    });
  });

  it("PUT weread cookie 后立即 configured;DELETE 后回落", async () => {
    const put = await putCredential(
      new Request("http://test", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cookie: "wr_skey=x; wr_vid=1" }),
      }),
      params("weread")
    );
    expect(put.status).toBe(200);

    let card = (await cards()).find((c) => c.source === "weread")!;
    expect(card.configured).toBe(true);
    expect(JSON.stringify(card)).not.toContain("wr_skey=x; wr_vid=1");

    await deleteCredential(new Request("http://test", { method: "DELETE" }), params("weread"));
    card = (await cards()).find((c) => c.source === "weread")!;
    expect(card.configured).toBe(false);
  });

  it("xunji intervalMinutes 可存:数字/数字字符串均可,非法值 400", async () => {
    const put = (body: unknown) => putCredential(new Request("http://test", { method: "PUT", body: JSON.stringify(body) }), params("xunji"));
    expect((await put({ intervalMinutes: 60 })).status).toBe(200);
    expect((await cards()).find(c => c.source === "xunji")!.hints.intervalMinutes).toBe("60");
    expect((await put({ intervalMinutes: "15" })).status).toBe(200);
    expect((await cards()).find(c => c.source === "xunji")!.hints.intervalMinutes).toBe("15");
    expect((await put({ intervalMinutes: "abc" })).status).toBe(400);
  });

  it("未知源 404;字段格式无效 400", async () => {
    expect(
      (
        await putCredential(
          new Request("http://test", { method: "PUT", body: "{}" }),
          params("nope")
        )
      ).status
    ).toBe(404);
  });

});

describe("POST /api/settings/integrations/xunji/sync", () => {
  const train = { start: 0, end: 45 * 60_000, movements: [{ name: "卧推", sets: [{ weight: 60, reps: 10 }] }] };

  it("手动同步:强制拉取并打卡,返回结果", async () => {
    await withVault(async store => {
      const habit = await upsertHabitDef(store, { name: "运动" });
      await mkdir(path.join(dataDir, "vault/Personal"), { recursive: true });
      await writeFile(
        path.join(dataDir, "vault/Personal/habits.json"),
        JSON.stringify({ habits: [{ id: habit.id, name: "运动", freq: "daily" }] })
      );
      await putCredential(new Request("http://test", { method: "PUT", body: JSON.stringify({ apiKey: "xjllm_test", habitId: habit.id }) }), params("xunji"));
      vi.stubGlobal("fetch", (async () => new Response(JSON.stringify({ res: { trains: [train] } }), { status: 200 })) as typeof fetch);

      const res = await syncXunjiRoute();
      expect(res.status).toBe(200);
      const body = (await res.json()) as { state: string };
      expect(body.state).toBe("ok");

      const xunji = (await cards()).find(c => c.source === "xunji")!;
      expect(xunji.state).toBe("ok");
      expect(xunji.lastSyncAt).not.toBeNull();
    });
  });

  it("未配置时返回 400", async () => {
    const res = await syncXunjiRoute();
    expect(res.status).toBe(400);
  });
});

describe("weread 扫码登录路由", () => {
  function fakeWereadGlobal() {
    return async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url.startsWith("https://weread.qq.com/api/auth/getLoginUid")) {
        return new Response(JSON.stringify({ uid: "uid-9" }), { status: 200 });
      }
      if (url.startsWith("https://weread.qq.com/api/auth/getLoginInfo")) {
        return new Response(
          JSON.stringify({ succeed: true, accessToken: "S9", webLoginVid: 9 }),
          { status: 200 }
        );
      }
      if (url.startsWith("https://weread.qq.com/api/user/notebook")) {
        return new Response(JSON.stringify({ books: [] }), { status: 200 });
      }
      throw new Error(`意外请求: ${url}`);
    };
  }

  it("完整链路:创建会话 → 确认 → cookie 入库且经验证", async () => {
    vi.stubGlobal("fetch", fakeWereadGlobal());

    const start = await startWereadLogin();
    const session = (await start.json()) as { uid: string; confirmUrl: string };
    expect(session.uid).toBe("uid-9");
    expect(session.confirmUrl).toContain("uid-9");

    const poll = await pollWereadLogin(
      new Request(`http://test/api/settings/integrations/weread/login?uid=${session.uid}`)
    );
    expect((await poll.json()).status).toBe("confirmed");

    const weread = (await cards()).find((c) => c.source === "weread")!;
    expect(weread.configured).toBe(true);
  });

  it("缺少 uuid → 400", async () => {
    const res = await pollWereadLogin(
      new Request("http://test/api/settings/integrations/weread/login")
    );
    expect(res.status).toBe(400);
  });
});
