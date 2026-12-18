import { createCipheriv, createHash } from "node:crypto";
import { BbdcError, object, parseRemote, shanghaiDate, validDate, type Remote } from "./client";

const ENDPOINT = "https://learnywhere.cn/api/bb/dashboard/profile/search";
export class UserIdError extends Error {
  constructor() { super("请输入有效的本人用户 ID，或 learnywhere.cn 官方分享链接中的 userId。"); }
}
export function parseUserId(input: unknown): string {
  if (typeof input !== "string" || input.length > 2048 || /\s/.test(input)) throw new UserIdError();
  let id = input;
  if (input.startsWith("https://")) {
    const url = new URL(input);
    if (url.origin !== "https://learnywhere.cn" || url.username || url.password || url.searchParams.getAll("userId").length !== 1) throw new UserIdError();
    id = url.searchParams.get("userId")!;
  }
  if (!/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(Number(id))) throw new UserIdError();
  return id;
}

/** Independently encoded wire fields observed in vocab-card- (MIT), commit 2831f7a. */
export function buildSid(input: string): string {
  const id = parseUserId(input);
  const wire = `umid=2d6bed51365d48070db91741b651ae&installQT=0&user_id=${id}&timezone=480&channel=isCool&udid=aaKANB7MGlkDAGUYdwRRiaYB&app_id=600000001&device=Xiaomi|MI 9|MI 9|9&version=5.9.20&installLE=0`;
  const cipher = createCipheriv("des-ede3-cbc", Buffer.from("iscooleriscooleriscooler"), Buffer.from("0171617a02777378", "hex"));
  return Buffer.concat([cipher.update(wire, "utf8"), cipher.final()]).toString("base64").match(/.{1,60}/g)!.join(" ");
}

export function parseNative(raw: unknown, now = new Date()): Remote {
  const envelope = object(raw);
  if (envelope.result_code !== 200 || "error" in envelope || "error_body" in envelope) throw new BbdcError("response");
  const body = object(envelope.data_body);
  if (!Array.isArray(body.learnList) || body.learnList.length > 3660) throw new BbdcError("response");
  const time = body.currentTimeMillis;
  if (time !== undefined && (typeof time !== "number" || !Number.isSafeInteger(time) || !Number.isFinite(new Date(time).getTime()))) throw new BbdcError("response");
  const today = shanghaiDate(time === undefined ? now : new Date(time as number));
  const records = body.learnList.map(raw => {
    const row = object(raw);
    let date = row.date;
    if (date === "今日") date = today;
    else if (typeof date === "string" && /^\d{2}-\d{2}$/.test(date)) {
      const candidate = `${today.slice(0, 4)}-${date}`;
      date = candidate > today ? `${Number(today.slice(0, 4)) - 1}-${row.date}` : candidate;
      // Short dates belong to the recent dashboard, not an inferred historical year.
      if (!validDate(date) || Date.parse(today) - Date.parse(date) > 31 * 86400_000) throw new BbdcError("response");
    }
    return { date, timestamp: row.timestamp, learned: row.learnNum, reviewed: row.reviewNum };
  });
  return parseRemote({ authenticated: true, accountId: null, records });
}

export async function readNative(input: string, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<Remote> {
  const id = parseUserId(input);
  const request = async (url: string) => {
    let response: Response;
    try { response = await fetchImpl(url, { headers: { Accept: "application/json" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000) }); }
    catch { throw new BbdcError("network"); }
    if (response.status === 401 || response.status === 403) throw new BbdcError("auth");
    if (response.status === 429) throw new BbdcError("rate");
    if (!response.ok) throw new BbdcError("service");
    try { return parseNative(await response.json(), now); }
    catch { throw new BbdcError("response"); }
  };
  const remote = await request(`${ENDPOINT}?sid=${encodeURIComponent(buildSid(id))}`);
  const anonymous = await request(ENDPOINT);
  if (!remote.records.length || JSON.stringify(remote.records) === JSON.stringify(anonymous.records)) throw new BbdcError("response");
  // Local binding identity, NOT an upstream proof of account ownership.
  return { ...remote, accountId: createHash("sha256").update(`bbdc-user:${id}`).digest("hex") };
}
