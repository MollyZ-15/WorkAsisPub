export type RecordDay = { date: string; learned: number; reviewed: number };
export type Remote = { accountId: string | null; records: RecordDay[] };
const messages = {
  protocol: "未配置可信只读网关；原生匿名接口不能证明认证或归属。",
  auth: "认证被拒绝，已暂停；请更新凭据并重新检测。",
  response: "响应契约不符合要求，未导入任何数据。",
  network: "网络请求失败，未能确认凭据是否有效。",
  service: "远端服务暂不可用。",
  rate: "远端限流，请等待退避时间后重试。",
};
export class BbdcError extends Error {
  constructor(public kind: keyof typeof messages) { super(messages[kind]); }
}
export const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new BbdcError("response");
  return value as Record<string, unknown>;
};
export const shanghaiDate = (date: Date) => new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
export function validDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export function parseRemote(raw: unknown): Remote {
  const data = object(raw);
  if (data.authenticated !== true || "error" in data || "code" in data || "result_code" in data || !Array.isArray(data.records) || data.records.length > 3660) throw new BbdcError("response");
  if (data.accountId !== null && (typeof data.accountId !== "string" || !data.accountId.trim() || data.accountId.length > 200)) throw new BbdcError("response");
  const dates = new Set<string>();
  const records = data.records.map((raw): RecordDay => {
    const row = object(raw);
    let date = row.date;
    if (date === undefined && typeof row.timestamp === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(row.timestamp) && Number.isFinite(Date.parse(row.timestamp))) date = shanghaiDate(new Date(row.timestamp));
    if (!validDate(date) || dates.has(date)) throw new BbdcError("response");
    dates.add(date);
    const count = (value: unknown) => {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new BbdcError("response");
      return value;
    };
    return { date, learned: count(row.learned), reviewed: count(row.reviewed) };
  }).sort((a, b) => a.date.localeCompare(b.date));
  return { accountId: data.accountId as string | null, records };
}
export async function readRemote(cookie: string, fetchImpl: typeof fetch = fetch, endpoint = process.env.BBDC_GATEWAY_URL ?? ""): Promise<Remote> {
  let url: URL;
  try { url = new URL(endpoint); } catch { throw new BbdcError("protocol"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new BbdcError("protocol");
  if (!cookie || /[\r\n]/.test(cookie)) throw new BbdcError("auth");
  let res: Response;
  try { res = await fetchImpl(url, { headers: { Cookie: cookie, Accept: "application/json" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000) }); }
  catch { throw new BbdcError("network"); }
  if (res.status === 401 || res.status === 403) throw new BbdcError("auth");
  if (res.status === 429) throw new BbdcError("rate");
  if (!res.ok) throw new BbdcError("service");
  try { return parseRemote(await res.json()); } catch { throw new BbdcError("response"); }
}
