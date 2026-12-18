import type { XunjiTrain } from "./summary";

/**
 * 训记 Open API 客户端(spec 2026-09-24):POST 按天拉取训练,
 * Bearer xjllm_ key 鉴权;401/403 → unauthorized(卡片显示凭据过期),
 * 其他非 2xx → http,响应非 JSON → bad_payload。
 */

const API_URL = "https://trains.xunjiapp.cn/api_trains_for_llm_v2";

export class XunjiError extends Error {
  constructor(
    public code: "unauthorized" | "http" | "bad_payload" | "rate_limited",
    message: string
  ) {
    super(message);
    this.name = "XunjiError";
  }
}

/** body 级错误(官方文档:错误可能以 200 + error 字段返回)。 */
function mapBodyError(msg: string): XunjiError {
  if (/too frequent/i.test(msg)) return new XunjiError("rate_limited", "训记限频(too frequent),稍后自动重试");
  if (/apikey/i.test(msg)) return new XunjiError("unauthorized", "训记 API Key 无效或已过期");
  return new XunjiError("http", `训记 API 错误:${msg}`);
}

export async function fetchTrainDay(
  datestr: string,
  key: string,
  fetchImpl: typeof fetch = fetch
): Promise<XunjiTrain[]> {
  const res = await fetchImpl(API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      schema_version: "train_open_api_v2",
      datestr,
      include_full_data: false,
    }),
  });
  if (res.status === 401 || res.status === 403) {
    throw new XunjiError("unauthorized", "训记 API Key 无效或已过期");
  }
  if (!res.ok) {
    throw new XunjiError("http", `训记 API 返回 ${res.status}`);
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new XunjiError("bad_payload", "训记 API 响应不是 JSON");
  }
  const root = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (!("res" in root)) {
    const msg =
      typeof root.error === "string" ? root.error
      : typeof root.message === "string" ? root.message
      : "";
    if (msg !== "") throw mapBodyError(msg);
  }
  const res2 = typeof root.res === "object" && root.res !== null ? (root.res as Record<string, unknown>) : {};
  return Array.isArray(res2.trains) ? (res2.trains as XunjiTrain[]) : [];
}
