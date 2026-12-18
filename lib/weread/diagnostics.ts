import "server-only";
import { WEREAD_SKILL_VERSION } from "./protocol";
import { getCredential, setCredential } from "@/lib/settings/credentials";

type Failure = "auth" | "permission" | "service" | "network" | "timeout" | "response" | "upgrade";
export const DIAGNOSTIC_MESSAGES: Record<Failure, string> = {
  auth: "服务端拒绝认证，请检查或重新获取 Key（不等于已确认过期）。",
  permission: "服务端拒绝访问，权限原因尚未确认。",
  service: "微信读书服务返回错误，不能据此判断 Key 失效。",
  network: "网络连接失败，不能据此判断 Key 失效。",
  timeout: "请求超时，请稍后复测。",
  response: "响应结构不符合当前文档，无法确认数据。",
  upgrade: "服务端要求升级 API 文档版本，诊断已暂停。",
};

export type DiagnosticCheck = {
  name: string;
  state: "ok" | Failure;
  fields: string[];
  counts: Record<string, number>;
  hasMore: boolean | null;
};
export type DiagnosticResult = {
  at: string;
  auth: "verified" | "rejected" | "unknown";
  success: boolean;
  sampledBooks: number;
  checks: DiagnosticCheck[];
};
export type ApiKeyStatus = {
  configured: boolean;
  savedAt: string | null;
  firstVerifiedAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  latest: DiagnosticResult | null;
};
type Stored = Record<string, unknown> & { key: string; status: ApiKeyStatus };
const SOURCE = "weread-api-key";
const EMPTY: ApiKeyStatus = {
  configured: false, savedAt: null, firstVerifiedAt: null,
  lastSuccessAt: null, lastFailureAt: null, latest: null,
};

export function apiKeyStatus(db: string): ApiKeyStatus {
  return getCredential<Stored>(db, SOURCE)?.status ?? { ...EMPTY };
}

class GatewayError extends Error {
  constructor(readonly kind: Failure) { super(DIAGNOSTIC_MESSAGES[kind]); }
}
function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new GatewayError("response");
  }
  return value as Record<string, unknown>;
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new GatewayError("response");
  return value;
}
function fields(value: Record<string, unknown>, allowed: string[]): string[] {
  return allowed.filter((field) => value[field] !== undefined && value[field] !== null);
}
function more(value: unknown): boolean | null {
  return value === 1 || value === true ? true : value === 0 || value === false ? false : null;
}

async function gateway(key: string, api: string, params: Record<string, unknown>, signal: AbortSignal) {
  try {
    const res = await fetch("https://i.weread.qq.com/api/agent/gateway", {
      method: "POST", cache: "no-store", redirect: "error", signal,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...params, api_name: api, skill_version: WEREAD_SKILL_VERSION }),
    });
    if (res.status === 401) throw new GatewayError("auth");
    if (res.status === 403) throw new GatewayError("permission");
    if (!res.ok) throw new GatewayError("service");
    // Bound the body as well as the request count; never retain raw content.
    const reader = res.body?.getReader();
    if (!reader) throw new GatewayError("response");
    let text = "", bytes = 0;
    const decoder = new TextDecoder();
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 2_000_000) throw new GatewayError("response");
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally { await reader.cancel(); }
    let data: Record<string, unknown>;
    try { data = object(JSON.parse(text)); }
    catch { throw new GatewayError("response"); }
    // The published docs do not define auth errcodes. Do not guess from messages.
    if (data.errcode !== undefined && data.errcode !== 0) throw new GatewayError("service");
    return data;
  } catch (error) {
    if (error instanceof GatewayError) throw error;
    throw new GatewayError(signal.aborted ? "timeout" : "network");
  }
}

// Single process-wide run: prevent overlapping tabs from racing credential writes.
let running = false;
export async function diagnoseApiKey(db: string, newKey?: string) {
  if (running) return { error: "诊断正在进行，请稍后再试。", status: 409 } as const;
  running = true;
  try {
    const stored = getCredential<Stored>(db, SOURCE);
    const key = newKey ?? stored?.key;
    if (!key) return { error: "请先粘贴 API Key。", status: 400 } as const;
    const sameKey = key === stored?.key;
    const previous = sameKey ? stored!.status : { ...EMPTY };
    const result: DiagnosticResult = {
      at: new Date().toISOString(), auth: "unknown", success: false, sampledBooks: 0, checks: [],
    };
    const deadline = AbortSignal.timeout(45_000);
    let stopped = false;
    async function check(name: string, api: string, params: Record<string, unknown>, summarize: (data: Record<string, unknown>, check: DiagnosticCheck) => void) {
      if (stopped) return;
      const item: DiagnosticCheck = { name, state: "ok", fields: [], counts: {}, hasMore: null };
      try {
        const data = await gateway(key!, api, params, AbortSignal.any([deadline, AbortSignal.timeout(8_000)]));
        summarize(data, item);
        result.auth = "verified";
      } catch (error) {
        item.state = error instanceof GatewayError ? error.kind : "response";
        item.fields = []; item.counts = {}; item.hasMore = null;
        if (item.state === "auth") result.auth = "rejected";
        stopped = ["auth", "permission", "upgrade"].includes(item.state) || deadline.aborted;
      }
      result.checks.push(item);
    }
    let bookId: string | undefined;
    await check("书架", "/shelf/sync", {}, (data, item) => {
      const books = array(data.books), albums = array(data.albums);
      const mp = data.mp != null && Object.keys(object(data.mp)).length > 0 ? 1 : 0;
      item.counts = { "电子书": books.length, "专辑/有声书": albums.length, "文章收藏入口": mp, "书架可见条目": books.length + albums.length + mp };
      item.fields = fields(data, ["books", "albums", "mp", "archive", "bookCount"]);
      bookId = books.map((book) => object(book).bookId).find((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 256);
    });
    await check("笔记本首页", "/user/notebooks", { count: 20 }, (data, item) => {
      const books = array(data.books);
      item.counts["本页笔记本"] = books.length;
      for (const [field, label] of [["totalBookCount", "服务端笔记本总数"], ["totalNoteCount", "服务端笔记总数（含书签）"]]) {
        const n = data[field];
        if (typeof n === "number" && Number.isFinite(n) && n >= 0) item.counts[label] = n;
      }
      item.fields = fields(data, ["totalBookCount", "totalNoteCount", "hasMore"]);
      item.hasMore = more(data.hasMore);
      // Prefer a book with notes so the bounded sample can verify personal content.
      const id = books.map((book) => object(book).bookId).find((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 256);
      bookId = id ?? bookId;
    });
    if (bookId && !stopped) {
      result.sampledBooks = 1;
      await check("样本书籍详情", "/book/info", { bookId }, (data, item) => {
        item.fields = fields(data, ["bookId", "title", "author", "cover", "intro", "category", "publisher", "publishTime", "isbn", "wordCount"]);
        if (!item.fields.length) throw new GatewayError("response");
      });
      await check("样本阅读进度", "/book/getprogress", { bookId }, (data, item) => {
        item.fields = fields(object(data.book), ["chapterUid", "chapterOffset", "progress", "updateTime", "recordReadingTime", "finishTime", "isStartReading"]);
      });
      await check("样本划线", "/book/bookmarklist", { bookId }, (data, item) => {
        const highlights = array(data.updated);
        item.counts["本次返回划线"] = highlights.length;
        item.fields = ["bookmarkId", "chapterUid", "markText", "createTime", "range"].filter((field) => highlights.some((entry) => object(entry)[field] != null));
      });
      await check("样本个人想法/点评首页", "/review/list/mine", { bookid: bookId, count: 20, synckey: 0 }, (data, item) => {
        const reviews = array(data.reviews);
        item.counts["本页想法/点评"] = reviews.length;
        if (typeof data.totalCount === "number" && Number.isFinite(data.totalCount) && data.totalCount >= 0) item.counts["服务端样本想法/点评总数"] = data.totalCount;
        item.hasMore = more(data.hasMore);
        item.fields = ["reviewId", "content", "abstract", "range", "chapterUid", "createTime"].filter((field) => reviews.some((entry) => object(object(entry).review)[field] != null));
      });
    }
    result.success = result.checks.every((item) => item.state === "ok");
    // A new key replaces only this separate credential after a verified read.
    const saved = sameKey || result.auth === "verified";
    const status: ApiKeyStatus = {
      configured: saved,
      savedAt: previous.savedAt ?? (saved ? result.at : null),
      firstVerifiedAt: previous.firstVerifiedAt ?? (result.auth === "verified" ? result.at : null),
      lastSuccessAt: result.success ? result.at : previous.lastSuccessAt,
      lastFailureAt: result.success ? previous.lastFailureAt : result.at,
      latest: result,
    };
    if (saved) setCredential(db, SOURCE, { key, status });
    return { status: 200, saved, attempt: result, connection: saved ? status : apiKeyStatus(db) } as const;
  } finally { running = false; }
}
