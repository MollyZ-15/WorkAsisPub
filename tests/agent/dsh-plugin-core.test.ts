import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  TOOL_PREFIX,
  classifyApproval,
  createCallbackExecutor,
  fetchToolListing,
  toParameterSpec,
} from "../../server/dsh-plugin/core.mjs";

type Spec = Record<string, { type: string; required?: boolean; description?: string; enum?: unknown[]; items?: unknown }>;

function fakeRes(body: unknown, init: { ok?: boolean; status?: number } = {}): Response {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
  } as unknown as Response;
}

const silentLog = { warn: () => {} } as unknown as Console;

describe("toParameterSpec", () => {
  it("JSON Schema 转 ParameterSchemaSpec:required 数组转逐字段标记", () => {
    const spec = toParameterSpec({
      type: "object",
      properties: {
        habit: { type: "string", description: "习惯名" },
        date: { type: "string", description: "YYYY-MM-DD" },
        mode: { type: "string", enum: ["supplement", "extra"] },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["habit"],
    }) as Spec;
    expect(spec.habit).toEqual({ type: "string", required: true, description: "习惯名" });
    expect(spec.date).toEqual({ type: "string", description: "YYYY-MM-DD" });
    expect(spec.mode).toEqual({ type: "string", enum: ["supplement", "extra"] });
    expect(spec.tags).toEqual({ type: "array", items: { type: "string" } });
  });

  it("空/非法输入返回空 spec;无 required 数组不炸", () => {
    expect(toParameterSpec(null)).toEqual({});
    expect(toParameterSpec(undefined)).toEqual({});
    expect(toParameterSpec({ properties: { a: { type: "string" } } })).toEqual({
      a: { type: "string" },
    });
    expect(toParameterSpec({ properties: { bad: null } })).toEqual({});
  });

  it("缺 type 时默认 string", () => {
    const spec = toParameterSpec({ properties: { x: { description: "d" } } }) as Spec;
    expect(spec.x.type).toBe("string");
  });
});

describe("classifyApproval", () => {
  it("只读工具放行", () => {
    expect(classifyApproval(`${TOOL_PREFIX}query_stats`)).toBe("allow");
  });

  it("写工具逐次 ask", () => {
    expect(classifyApproval(`${TOOL_PREFIX}check_habit`)).toBe("ask");
    expect(classifyApproval(`${TOOL_PREFIX}add_plan_item`)).toBe("ask");
  });

  it("writeVerdict=allow 时写工具放行,只读不受影响", () => {
    expect(classifyApproval(`${TOOL_PREFIX}check_habit`, "allow")).toBe("allow");
    expect(classifyApproval(`${TOOL_PREFIX}query_stats`, "allow")).toBe("allow");
  });

  it("非本插件工具交回瀑布", () => {
    expect(classifyApproval("bash")).toBeNull();
    expect(classifyApproval("query_stats")).toBeNull();
    expect(classifyApproval("")).toBeNull();
  });
});

describe("createCallbackExecutor", () => {
  it("成功:带共享密钥 POST,返回 result", async () => {
    const fetchImpl = vi.fn(async () => fakeRes({ ok: true, result: { done: true } }));
    const execute = createCallbackExecutor({
      callbackUrl: "http://app/api/internal/agent-tools",
      secret: "s3cret",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await execute("check_habit", { habit: "阅读" }, "native-session");
    expect(result).toEqual({ done: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://app/api/internal/agent-tools");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-dsh-internal"]).toBe("s3cret");
    expect(JSON.parse(init.body as string)).toEqual({ name: "check_habit", args: { habit: "阅读" }, sessionId: "native-session" });
  });

  it("领域错误 ok:false → 抛错带 error 文本", async () => {
    const execute = createCallbackExecutor({
      callbackUrl: "http://x",
      secret: "s",
      fetchImpl: (async () => fakeRes({ ok: false, error: "未知工具" })) as unknown as typeof fetch,
    });
    await expect(execute("nope", {})).rejects.toThrow("未知工具");
  });

  it("HTTP 非 2xx → 抛错", async () => {
    const execute = createCallbackExecutor({
      callbackUrl: "http://x",
      secret: "s",
      fetchImpl: (async () => fakeRes({}, { ok: false, status: 403 })) as unknown as typeof fetch,
    });
    await expect(execute("check_habit", {})).rejects.toThrow("HTTP 403");
  });
});

describe("fetchToolListing", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("成功返回 tools 数组", async () => {
    const tools = [{ name: "check_habit", description: "d", parameters: {} }];
    const result = await fetchToolListing({
      callbackUrl: "http://x",
      secret: "s",
      fetchImpl: (async () => fakeRes({ tools })) as unknown as typeof fetch,
    });
    expect(result).toEqual(tools);
  });

  it("重试后仍失败返回 [](不阻断启动)", async () => {
    const fetchImpl = vi.fn(async () => fakeRes({}, { ok: false, status: 503 }));
    const promise = fetchToolListing({
      callbackUrl: "http://x",
      secret: "s",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      attempts: 3,
      delayMs: 100,
      log: silentLog,
    });
    await vi.runAllTimersAsync();
    expect(await promise).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("清单缺 tools 数组视为失败并重试", async () => {
    const fetchImpl = vi.fn(async () => fakeRes({}));
    const promise = fetchToolListing({
      callbackUrl: "http://x",
      secret: "s",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      attempts: 2,
      delayMs: 10,
      log: silentLog,
    });
    await vi.runAllTimersAsync();
    expect(await promise).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
