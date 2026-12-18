import { describe, it, expect } from "vitest";
import { fetchTrainDay, XunjiError } from "@/lib/xunji/client";

/** 训记 Open API 客户端(spec 2026-09-24):POST 按天拉取,Bearer xjllm_ key。 */
describe("fetchTrainDay", () => {
  const okResponse = (trains: unknown) =>
    new Response(JSON.stringify({ res: { trains } }), { status: 200 });

  it("POST 正确地址/头/请求体,返回 res.trains", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return okResponse([{ datestr: "2026-09-24", movements: [] }]);
    };
    const trains = await fetchTrainDay("2026-09-24", "xjllm_test", fetchImpl);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://trains.xunjiapp.cn/api_trains_for_llm_v2");
    expect(calls[0].init?.method).toBe("POST");
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer xjllm_test");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      schema_version: "train_open_api_v2",
      datestr: "2026-09-24",
      include_full_data: false,
    });
    expect(trains).toHaveLength(1);
  });

  it("当天无训练:res.trains 缺失/空 → 空数组", async () => {
    const fetchImpl: typeof fetch = async () => okResponse(undefined);
    expect(await fetchTrainDay("2026-09-24", "k", fetchImpl)).toEqual([]);
  });

  it("401/403 → XunjiError unauthorized", async () => {
    const fetchImpl: typeof fetch = async () => new Response("{}", { status: 401 });
    await expect(fetchTrainDay("2026-09-24", "bad", fetchImpl)).rejects.toMatchObject({
      name: "XunjiError",
      code: "unauthorized",
    });
  });

  it("其他非 2xx → XunjiError http;JSON 解析失败 → bad_payload", async () => {
    const down: typeof fetch = async () => new Response("err", { status: 500 });
    await expect(fetchTrainDay("2026-09-24", "k", down)).rejects.toMatchObject({ code: "http" });
    const garbage: typeof fetch = async () => new Response("not json", { status: 200 });
    await expect(fetchTrainDay("2026-09-24", "k", garbage)).rejects.toMatchObject({ code: "bad_payload" });
  });

  it("类型守卫:XunjiError 可 instanceof 判定", async () => {
    const down: typeof fetch = async () => new Response("err", { status: 500 });
    const err = await fetchTrainDay("2026-09-24", "k", down).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(XunjiError);
  });

  it("body 级错误(官方文档):too frequent → rate_limited;apikey invalid → unauthorized", async () => {
    const frequent: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "too frequent", retry_after_ms: 15000 }), { status: 200 });
    await expect(fetchTrainDay("2026-09-24", "k", frequent)).rejects.toMatchObject({ code: "rate_limited" });
    const badKey: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "apikey invalid" }), { status: 200 });
    await expect(fetchTrainDay("2026-09-24", "k", badKey)).rejects.toMatchObject({ code: "unauthorized" });
  });
});
