import "server-only";
import { WEREAD_SKILL_VERSION } from "./protocol";

export type Failure = "auth" | "permission" | "network" | "timeout" | "rate-limit" | "service" | "response" | "upgrade" | "unconfigured";
const messages: Record<Failure, string> = {
  auth: "认证被拒绝，请到设置更新凭据。", permission: "访问权限被拒绝，请到设置检查授权。",
  network: "网络连接失败，将自动重试。", timeout: "微信读书请求超时，将自动重试。",
  "rate-limit": "微信读书请求限流，将退避重试。", service: "微信读书服务错误，将自动重试。",
  response: "微信读书响应不完整，将重试补全。", upgrade: "官方接口要求升级，同步已暂停。",
  unconfigured: "请先到设置授权并保存微信读书 API Key。",
};
export class ImportError extends Error {
  constructor(readonly kind: Failure) { super(messages[kind]); }
}
export function upgradeNotice(data: Record<string, unknown>): string | null {
  const info = data.upgrade_info;
  return info && typeof info === "object" && text((info as Record<string, unknown>).latest_version)
    ? text((info as Record<string, unknown>).latest_version)
    : null;
}
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ImportError("response");
  return value as Record<string, unknown>;
}
export function array(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new ImportError("response");
  return value.map(object);
}
export const text = (v: unknown): string => typeof v === "string" ? v.trim() : "";
export const seconds = (v: unknown): number => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
export type ShelfBook = { bookId: string; title: string; author: string; cover: string; readUpdateTime: number; finishReading: boolean };

export function parseShelfBooks(data: Record<string, unknown>): ShelfBook[] {
  const seen = new Set<string>();
  return array(data.books).filter((b) => b.isMP !== 1 && b.isMP !== true && b.type !== "mp" && b.type !== "article" && b.type !== "album").map((b) => {
    const bookId = text(b.bookId), title = text(b.title);
    if (!bookId || bookId.length > 256 || seen.has(bookId)) throw new ImportError("response");
    seen.add(bookId);
    return { bookId, title, author: text(b.author), cover: text(b.cover), readUpdateTime: seconds(b.readUpdateTime), finishReading: b.finishReading === 1 };
  });
}

export function gatewayClient(key: string, fetchImpl: typeof fetch = fetch) {
  async function call(api: string, params: Record<string, unknown> = {}) {
    const signal = AbortSignal.timeout(15_000);
    try {
      const res = await fetchImpl("https://i.weread.qq.com/api/agent/gateway", {
        method: "POST", cache: "no-store", redirect: "error", signal,
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...params, api_name: api, skill_version: WEREAD_SKILL_VERSION }),
      });
      if (res.status === 401) throw new ImportError("auth");
      if (res.status === 403) throw new ImportError("permission");
      if (res.status === 429) throw new ImportError("rate-limit");
      if (!res.ok) throw new ImportError("service");
      const reader = res.body?.getReader();
      if (!reader) throw new ImportError("response");
      let raw = "", size = 0;
      const decoder = new TextDecoder();
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > 16_000_000) throw new ImportError("response");
          raw += decoder.decode(chunk.value, { stream: true });
        }
        raw += decoder.decode();
      } finally { await reader.cancel(); }
      let data: Record<string, unknown>;
      try { data = object(JSON.parse(raw)); } catch { throw new ImportError("response"); }
      if (data.errcode !== undefined && data.errcode !== 0) throw new ImportError("service");
      return data;
    } catch (error) {
      if (error instanceof ImportError) throw error;
      throw new ImportError(signal.aborted ? "timeout" : "network");
    }
  }
  return {
    call,
    async shelf(): Promise<ShelfBook[]> {
      const data = await call("/shelf/sync");
      // This endpoint is documented as a complete snapshot, not a paged notebook list.
      if (data.hasMore === 1 || data.hasMore === true) throw new ImportError("response");
      return parseShelfBooks(data);
    },
    async reviews(bookId: string, onPage: (items: Record<string, unknown>[]) => Promise<void>) {
      let synckey = 0;
      const seen = new Set<number>([0]);
      for (let page = 0; page < 500; page++) {
        const data = await call("/review/list/mine", { bookid: bookId, count: 100, synckey });
        const items = array(data.reviews).map((item) => object(item.review));
        await onPage(items);
        if (data.hasMore === 0 || data.hasMore === false) return;
        if (data.hasMore !== 1 && data.hasMore !== true) throw new ImportError("response");
        if (!items.length || typeof data.synckey !== "number" || !Number.isFinite(data.synckey) || seen.has(data.synckey)) throw new ImportError("response");
        synckey = data.synckey;
        seen.add(synckey);
      }
      throw new ImportError("response");
    },
  };
}
