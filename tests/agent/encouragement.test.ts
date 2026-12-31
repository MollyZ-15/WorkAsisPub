import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "../vault/fact-fixture";
import { rebuildIndex } from "@/lib/stats/habits";
import { setAiEnabled } from "@/lib/settings/ai";
import { maybeDailyEncouragement, aiEncouragementActive } from "@/lib/agent/encouragement";
import { readTaskbook, mutateTaskbook } from "@/lib/taskbook/store";
import type { AgentGateway } from "@/lib/agent/gateway";
import { GET as encouragementGET } from "@/app/api/encouragement/route";
import { getGateway } from "@/lib/agent/gateway";

let vaultDir: string;
let dataDir: string;

const TODAY = "2026-09-09";
const HABIT_SPORT = "h_yundong1"; // 运动

function stubGateway(reply: string, calls?: { n: number }): AgentGateway {
  return {
    registerTools() {},
    async *chat() {
      if (calls) calls.n += 1;
      yield reply;
    },
  };
}

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "enc-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "enc-data-"));
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/habits.json"),
    JSON.stringify({ habits: [{ id: HABIT_SPORT, name: "运动", freq: "daily" }] })
  );
  process.env.AGENT_BACKEND = "dsh";
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  process.env.APP_DB_PATH = path.join(dataDir, "app.db");
});

afterEach(async () => {
  delete process.env.AGENT_BACKEND;
  delete process.env.ENCOURAGEMENT_AUTO;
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
function appDb() {
  return path.join(dataDir, "app.db");
}

async function seedActivity() {
  const daily = new DailyNotes(store());
  await daily.checkHabit(TODAY, HABIT_SPORT, true);
  await daily.appendNote(TODAY, "今天状态不错");
  await rebuildIndex(store(), indexDb());
}

describe("aiEncouragementActive", () => {
  it("开关开启且真实后端 → true;开关关闭/mock 后端/AUTO=off → false", () => {
    expect(aiEncouragementActive(appDb())).toBe(false);
    setAiEnabled(appDb(), true);
    expect(aiEncouragementActive(appDb())).toBe(true);

    delete process.env.AGENT_BACKEND; // mock
    expect(aiEncouragementActive(appDb())).toBe(false);
    process.env.AGENT_BACKEND = "dsh";

    process.env.ENCOURAGEMENT_AUTO = "off";
    expect(aiEncouragementActive(appDb())).toBe(false);
  });
});

describe("开关与后端门控", () => {
  it("AI 全局开关关闭 → null,不调用 gateway", async () => {
    await seedActivity();
    const calls = { n: 0 };
    const text = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      stubGateway("鼓励", calls)
    );
    expect(text).toBeNull();
    expect(calls.n).toBe(0);
  });

  it("mock 后端 → null(不用 mock 冒充),不生成", async () => {
    delete process.env.AGENT_BACKEND; // 缺省即 mock
    setAiEnabled(appDb(), true);
    await seedActivity();
    const calls = { n: 0 };
    const text = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      stubGateway("mock 回复:收到", calls)
    );
    expect(text).toBeNull();
    expect(calls.n).toBe(0);
  });

  it("ENCOURAGEMENT_AUTO=off → null", async () => {
    process.env.ENCOURAGEMENT_AUTO = "off";
    setAiEnabled(appDb(), true);
    await seedActivity();
    const calls = { n: 0 };
    expect(
      await maybeDailyEncouragement(
        store(),
        indexDb(),
        appDb(),
        TODAY,
        stubGateway("鼓励", calls)
      )
    ).toBeNull();
    expect(calls.n).toBe(0);
  });
});

describe("生成与缓存", () => {
  it("AI 开启且真实后端:生成一句并缓存,数据未变时第二次直接读缓存", async () => {
    setAiEnabled(appDb(), true);
    await seedActivity();
    const calls = { n: 0 };
    const gw = stubGateway("运动已连续坚持,今天的节奏很好", calls);
    const first = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      gw
    );
    expect(first).toContain("坚持");
    expect(calls.n).toBe(1);

    const second = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      stubGateway("不应被使用", calls)
    );
    expect(second).toBe(first);
    expect(calls.n).toBe(1);
  });

  it("数据变化后重新生成并替换缓存", async () => {
    setAiEnabled(appDb(), true);
    await seedActivity();
    const calls = { n: 0 };
    const first = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      stubGateway("第一版", calls)
    );
    expect(first).toBe("第一版");
    expect(calls.n).toBe(1);

    // 数据变化:补一条小记 → 摘要指纹改变
    await new DailyNotes(store()).appendNote(TODAY, "又写了一句");

    const second = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      stubGateway("第二版", calls)
    );
    expect(second).toBe("第二版");
    expect(calls.n).toBe(2);

    // 数据不再变 → 读缓存
    const third = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      stubGateway("第三版", calls)
    );
    expect(third).toBe("第二版");
    expect(calls.n).toBe(2);
  });

  it("gateway 故障 → null,同一数据状态不重试;数据变化后允许重试", async () => {
    setAiEnabled(appDb(), true);
    await seedActivity();
    const broken: AgentGateway = {
      registerTools() {},
      // eslint-disable-next-line require-yield
      async *chat() {
        throw new Error("down");
      },
    };
    expect(
      await maybeDailyEncouragement(store(), indexDb(), appDb(), TODAY, broken)
    ).toBeNull();

    const calls = { n: 0 };
    expect(
      await maybeDailyEncouragement(
        store(),
        indexDb(),
        appDb(),
        TODAY,
        stubGateway("不应被使用", calls)
      )
    ).toBeNull();
    expect(calls.n).toBe(0);

    // 数据变化 → 允许重试,后端恢复则生成
    await new DailyNotes(store()).appendNote(TODAY, "补一句小记");
    expect(
      await maybeDailyEncouragement(
        store(),
        indexDb(),
        appDb(),
        TODAY,
        stubGateway("恢复后的鼓励", calls)
      )
    ).toBe("恢复后的鼓励");
    expect(calls.n).toBe(1);
  });

  it("gateway 故障后超过 30 分钟退避窗口,同一数据状态也允许重试", async () => {
    setAiEnabled(appDb(), true);
    await seedActivity();
    const broken: AgentGateway = {
      registerTools() {},
      // eslint-disable-next-line require-yield
      async *chat() {
        throw new Error("down");
      },
    };
    expect(
      await maybeDailyEncouragement(store(), indexDb(), appDb(), TODAY, broken)
    ).toBeNull();

    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 31 * 60_000);
      const calls = { n: 0 };
      expect(
        await maybeDailyEncouragement(
          store(),
          indexDb(),
          appDb(),
          TODAY,
          stubGateway("退避过后的鼓励", calls)
        )
      ).toBe("退避过后的鼓励");
      expect(calls.n).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gateway 返回空白 → null", async () => {
    setAiEnabled(appDb(), true);
    await seedActivity();
    expect(
      await maybeDailyEncouragement(
        store(),
        indexDb(),
        appDb(),
        TODAY,
        stubGateway("   ")
      )
    ).toBeNull();
  });

  it.each([false, true])("新增计划只在模板引用计划时重新生成 (%s)", async (includesPlans) => {
    setAiEnabled(appDb(), true);
    await seedActivity();
    if (includesPlans) {
      const { promptRel } = await import("@/lib/agent/prompts");
      await store().updateText(promptRel("encouragement"), () => "今天的计划：{{plansToday}}");
    }
    const calls = { n: 0 };
    const first = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      stubGateway("第一版", calls)
    );
    expect(first).toBe("第一版");
    expect(calls.n).toBe(1);

    const snap = await readTaskbook(store());
    await mutateTaskbook(store(), {
      operationId: "op-add-plan",
      expectedEtag: snap.etag,
      command: { kind: "create", plan: {
        id: "t_weekly01", goal: null, parentId: null, title: "写周报", notes: "",
        schedule: { precision: "day", start: TODAY, end: TODAY }, state: "todo",
      } },
    }, `${TODAY}T12:00:00Z`);

    const second = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      stubGateway("第二版", calls)
    );
    expect(second).toBe(includesPlans ? "第二版" : "第一版");
    expect(calls.n).toBe(includesPlans ? 2 : 1);
  });

  it("修改 vault 里的 encouragement.md 后重新生成(指纹含 prompt 文本)", async () => {
    setAiEnabled(appDb(), true);
    await seedActivity();
    const calls = { n: 0 };
    const first = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      stubGateway("第一版", calls)
    );
    expect(first).toBe("第一版");
    expect(calls.n).toBe(1);

    const { promptRel } = await import("@/lib/agent/prompts");
    await writeFile(
      path.join(vaultDir, promptRel("encouragement")),
      "全新的 prompt {{today}}"
    );

    const second = await maybeDailyEncouragement(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      stubGateway("第二版", calls)
    );
    expect(second).toBe("第二版");
    expect(calls.n).toBe(2);
  });
});

describe("GET /api/encouragement 流式", () => {
  it("joins an in-progress generation when the homepage revalidates", async () => {
    setAiEnabled(appDb(), true);
    await seedActivity();
    const { promptRel } = await import("@/lib/agent/prompts");
    await store().updateText(promptRel("encouragement"), () => "用日常口吻写鼓励，日期为 {{today}}。");
    const release = Promise.withResolvers<void>();
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      yield "今天";
      await release.promise;
      yield "状态很好";
    });
    try {
      const first = await encouragementGET(new Request("http://localhost/api/encouragement"));
      const reader = first.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe("今天");
      const refreshed = await encouragementGET(new Request("http://localhost/api/encouragement"));
      await reader.cancel(); // The first page may navigate away while the model is still running.
      release.resolve();
      expect(await refreshed.text()).toBe("今天状态很好");
      expect(chat).toHaveBeenCalledTimes(1);
      expect(chat).toHaveBeenCalledWith(expect.stringMatching(/^encouragement:\d{4}-\d{2}-\d{2}$/), expect.stringMatching(/用日常口吻写鼓励，日期为 \d{4}-\d{2}-\d{2}。/), "life", undefined, expect.objectContaining({ streamMode: "text", onProgress: expect.any(Function) }));
    } finally {
      release.resolve();
      chat.mockRestore();
    }
  });

  it("AI 关闭/未激活 → 空流", async () => {
    const res = await encouragementGET(new Request("http://localhost/api/encouragement"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(await res.text()).toBe("");
  });

  it("未命中缓存:逐 chunk 产出并写缓存;第二次请求单 chunk 命中缓存", async () => {
    setAiEnabled(appDb(), true);
    await seedActivity();
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      yield "坚持";
      yield "打卡";
    });
    try {
      const first = await encouragementGET(new Request("http://localhost/api/encouragement"));
      expect(await first.text()).toBe("坚持打卡");
      const second = await encouragementGET(new Request("http://localhost/api/encouragement"));
      expect(await second.text()).toBe("坚持打卡");
      expect(chat).toHaveBeenCalledTimes(1); // 第二次读缓存,不再生成
    } finally {
      chat.mockRestore();
    }
  });
});

it("late edits to yesterday's diary regenerate without injecting earlier encouragement", async () => {
  setAiEnabled(appDb(), true);
  await new DailyNotes(store()).appendNote("2026-09-08", "昨天剪完视频");
  const requests: string[] = [];
  const sessions: string[] = [];
  const gateway: AgentGateway = {
    registerTools() {},
    async *chat(id, request) {
      sessions.push(id);
      requests.push(request);
      yield requests.length === 1 ? "视频剪完值得开心" : "这次节奏更好了";
    },
  };
  expect(await maybeDailyEncouragement(store(), indexDb(), appDb(), TODAY, gateway)).toBe("视频剪完值得开心");
  await new DailyNotes(store()).appendNote("2026-09-08", "新补充".repeat(80) + "节奏更好了");
  expect(await maybeDailyEncouragement(store(), indexDb(), appDb(), TODAY, gateway)).toBe("这次节奏更好了");
  expect(sessions).toEqual([`encouragement:${TODAY}`, `encouragement:${TODAY}`]);
  expect(requests[1]).not.toContain("视频剪完值得开心");
  expect(requests[1]).not.toContain("近期已经说过的鼓励");
  expect(requests[1]).toContain("节奏更好了");
  expect(requests[1]).toContain("2026-09-08");
  expect(await maybeDailyEncouragement(store(), indexDb(), appDb(), TODAY, gateway)).toBe("这次节奏更好了");
  expect(requests).toHaveLength(2);
  await maybeDailyEncouragement(store(), indexDb(), appDb(), "2026-09-10", gateway);
  expect(sessions[2]).toBe("encouragement:2026-09-10");
});

it("typed SSE shares a safe reasoning stage and real incremental text before one terminal", async () => {
  setAiEnabled(appDb(), true);
  await seedActivity();
  const { readStreamEvents } = await import("@/lib/agent/stream-events");
  const req = () => new Request("http://test/api/encouragement", { headers: { "x-workasis-stream": "1" } });
  const observed = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* (_id, _prompt, domain, signal, options) {
    expect(domain).toBe("life");
    expect(signal).toBeUndefined(); // shared run is not owned by a page
    options?.onProgress?.({ phase: "running", event: "reasoning-delta", elapsedMs: 150_000, observedTextChars: 0, observedReasoningEvents: 120, observedToolEvents: 0 });
    yield "今天";
    await release.promise;
    yield "做得不错";
  });
  try {
    const first = await encouragementGET(req());
    const events: string[] = [];
    const result = readStreamEvents<{ text: string }>(first, event => {
      events.push(event.type);
      if (event.type === "text_delta") observed.resolve();
    });
    await observed.promise;
    expect(events).toContain("activity");
    expect(events).not.toContain("terminal");
    const second = await encouragementGET(req());
    release.resolve();
    expect((await result).result?.text).toBe("今天做得不错");
    expect((await readStreamEvents<{ text: string }>(second, () => {})).result?.text).toBe("今天做得不错");
    expect(chat).toHaveBeenCalledTimes(1);
    const cached = await encouragementGET(req());
    expect((await readStreamEvents<{ text: string }>(cached, () => {})).result?.text).toBe("今天做得不错");
    expect(chat).toHaveBeenCalledTimes(1);
  } finally { release.resolve(); chat.mockRestore(); }
});

it("typed SSE reports partial provider failure, then never returns the partial text as cached success", async () => {
  setAiEnabled(appDb(), true);
  await seedActivity();
  const { readStreamEvents } = await import("@/lib/agent/stream-events");
  const req = () => new Request("http://test/api/encouragement", { headers: { "x-workasis-stream": "1" } });
  const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
    yield "不完整";
    throw new Error("provider raw error");
  });
  try {
    const events: string[] = [];
    const result = await readStreamEvents<{ text: string }>(await encouragementGET(req()), e => events.push(e.type));
    expect(events).toContain("text_delta");
    expect(result.status).toBe("error");
    expect(result.error).not.toContain("provider raw error");
    const next: string[] = [];
    const backoff = await readStreamEvents<{ text: string }>(await encouragementGET(req()), e => next.push(e.type));
    expect(backoff.status).toBe("success");
    expect(backoff.result?.text).toBe("");
    expect(next).not.toContain("text_delta");
    expect(chat).toHaveBeenCalledTimes(1);
  } finally { chat.mockRestore(); }
});
