/**
 * 微信读书只读客户端(spec §4.5):cookie 定期拉取。
 * 扫码登录见 ./login.ts;登录态会随响应 set-cookie 轮换——
 * 调用方传入 onSetCookie 回调把新 cookie 写回凭据存储,即可长期续期;
 * 彻底过期时抛 WereadAuthError,由同步层落「状态灯」引导重新扫码。
 *
 * 走 weread.qq.com 网页端接口(/api/user、/web/book):新版扫码登录
 * 签发的是网页会话(wr_skey 为短 token),i.weread.qq.com 移动接口
 * 不认这个会话(-2012),网页端接口正常。
 */

export class WereadAuthError extends Error {
  constructor(message = "微信读书登录态已过期,请重新扫码登录") {
    super(message);
    this.name = "WereadAuthError";
  }
}

/** 从响应 set-cookie 中合并 wr_* 轮换;无变化返回 null。 */
export function mergeRefreshedCookies(
  current: string,
  setCookies: string[]
): string | null {
  const pairs = new Map<string, string>();
  for (const part of current.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    pairs.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  let changed = false;
  for (const sc of setCookies) {
    const first = sc.split(";")[0];
    const eq = first.indexOf("=");
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name.startsWith("wr_") || value === "" || pairs.get(name) === value) continue;
    pairs.set(name, value);
    changed = true;
  }
  if (!changed) return null;
  return [...pairs.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

export interface WereadNotebook {
  bookId: string;
  title: string;
  author: string;
}

export interface WereadBookmark {
  /** 划线原文 */
  markText: string;
  /** 章节名(可能缺失) */
  chapter?: string;
  /** 划线时间(秒级时间戳;可能缺失) */
  time?: number;
}

export interface WereadReadInfo {
  /** 阅读进度 0-100;接口未给出时为 null */
  progress: number | null;
  /** 微信读书侧已标记「读完」 */
  finished: boolean;
}

type FetchImpl = typeof fetch;

/** 响应 set-cookie 回调:同步层用它把轮换的登录态写回凭据存储。 */
export type OnSetCookie = (setCookies: string[]) => void;

const BASE = "https://weread.qq.com";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

async function getJson(
  cookie: string,
  path: string,
  fetchImpl: FetchImpl,
  onSetCookie?: OnSetCookie
): Promise<unknown> {
  const res = await fetchImpl(`${BASE}${path}`, {
    headers: { Cookie: cookie, "User-Agent": UA, Referer: "https://weread.qq.com/" },
    signal: AbortSignal.timeout(10000),
  });
  const setCookies = res.headers?.getSetCookie?.() ?? [];
  if (setCookies.length > 0) onSetCookie?.(setCookies);
  if (res.status === 401 || res.status === 403) throw new WereadAuthError();
  if (!res.ok) throw new Error(`微信读书接口错误: HTTP ${res.status}`);
  const body: unknown = await res.json();
  // weread 鉴权失效常返回 errcode -2012/-2010(登录态无效)
  if (
    typeof body === "object" &&
    body !== null &&
    typeof (body as Record<string, unknown>).errcode === "number" &&
    [-2012, -2010].includes((body as Record<string, unknown>).errcode as number)
  ) {
    throw new WereadAuthError();
  }
  return body;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** 有划线/想法的书列表:GET /api/user/notebook。 */
export async function listNotebooks(
  cookie: string,
  fetchImpl: FetchImpl = fetch,
  onSetCookie?: OnSetCookie
): Promise<WereadNotebook[]> {
  const body = await getJson(cookie, "/api/user/notebook", fetchImpl, onSetCookie);
  const books = (body as Record<string, unknown> | null)?.books;
  if (!Array.isArray(books)) return [];
  const out: WereadNotebook[] = [];
  for (const item of books) {
    const book = (item as Record<string, unknown>)?.book as
      | Record<string, unknown>
      | undefined;
    const bookId = str(book?.bookId);
    if (bookId === "") continue;
    out.push({ bookId, title: str(book?.title), author: str(book?.author) });
  }
  return out;
}

/** 划线列表:GET /web/book/bookmarklist?bookId=。 */
export async function getBookmarks(
  cookie: string,
  bookId: string,
  fetchImpl: FetchImpl = fetch,
  onSetCookie?: OnSetCookie
): Promise<WereadBookmark[]> {
  const body = await getJson(
    cookie,
    `/web/book/bookmarklist?bookId=${encodeURIComponent(bookId)}`,
    fetchImpl,
    onSetCookie
  );
  const updated = (body as Record<string, unknown> | null)?.updated;
  if (!Array.isArray(updated)) return [];
  const out: WereadBookmark[] = [];
  for (const item of updated) {
    const r = item as Record<string, unknown>;
    const markText = str(r.markText).trim();
    if (markText === "") continue;
    out.push({
      markText,
      ...(str(r.chapterName) !== "" ? { chapter: str(r.chapterName) } : {}),
      ...(typeof r.createTime === "number" ? { time: r.createTime } : {}),
    });
  }
  return out;
}

/** 阅读进度/读完标记:GET /web/book/readinfo?bookId=…(宽容解析;读完为 markedStatus=4)。 */
export async function getReadInfo(
  cookie: string,
  bookId: string,
  fetchImpl: FetchImpl = fetch,
  onSetCookie?: OnSetCookie
): Promise<WereadReadInfo> {
  const body = await getJson(
    cookie,
    `/web/book/readinfo?bookId=${encodeURIComponent(bookId)}&readingDetail=1&readingBookIndex=1&finishedDate=1`,
    fetchImpl,
    onSetCookie
  );
  const r = (body ?? {}) as Record<string, unknown>;
  // 网页端「读完」标记:markedStatus=4;旧字段 finishReading 兜底
  const finished =
    r.markedStatus === 4 || r.finishReading === 1 || r.finished === 1 || r.finished === true;
  // readingProgress/progress 可能是 0-100 或 0-1,宽容处理
  const raw =
    typeof r.readingProgress === "number"
      ? r.readingProgress
      : typeof r.progress === "number"
        ? r.progress
        : null;
  let progress: number | null = null;
  if (raw !== null && Number.isFinite(raw)) {
    progress = raw <= 1 ? Math.round(raw * 100) : Math.min(100, Math.round(raw));
  }
  if (finished) progress = 100;
  return { progress, finished };
}
