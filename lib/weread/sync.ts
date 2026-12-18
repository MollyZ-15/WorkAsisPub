import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { VaultStore } from "@/lib/vault/store";
import { listBooks } from "@/lib/library/library";
import {
  getBookmarks,
  getReadInfo,
  listNotebooks,
  mergeRefreshedCookies,
  WereadAuthError,
  type WereadBookmark,
} from "./client";
import {
  isConfigured,
  resolveString,
  setCredential,
} from "@/lib/settings/credentials";
import { importStatus, isDue, runImport, savedApiKey, withWereadLock } from "./import";

/**
 * 微信读书同步(spec §4.5,WorkAsis#25):
 * - 划线/想法只追加进作品文件 `workasis:weread` 区块,不覆盖正文;
 * - 进度写回 frontmatter progress;微信读书「读完」→ status=done
 *   (library 类目标由 goals 引擎自动计入,无需手动标记);
 * - cookie 过期/未配置 → 状态灯(expired/unconfigured),一键引导重配文案。
 * 官方 Key 优先走确认导入模块;无 Key 保留 Cookie 手动同步。
 * syncWereadIfDue 保留旧调用方的 Cookie 间隔语义,页面 GET 不再触发写入。
 */

export type WereadStateKind = "ok" | "expired" | "error" | "unconfigured" | "pending";

export interface WereadState {
  state: WereadStateKind;
  message: string;
  lastSyncAt: string | null;
  /** 上次同步:匹配到的书 / 新增划线数 */
  matchedBooks: number;
  newBookmarks: number;
  requiresConfirmation?: boolean;
  running?: boolean;
  paused?: boolean;
  canRetry?: boolean;
}

export const WEREAD_RECONFIG_GUIDE =
  "微信读书登录已失效:请到「设置 → 外部数据源」重新扫码登录(或在卡片里手动粘贴 cookie)。";

function openWereadDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS weread_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      state TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      last_sync_at TEXT,
      matched_books INTEGER NOT NULL DEFAULT 0,
      new_bookmarks INTEGER NOT NULL DEFAULT 0
    );
  `);
  return db;
}

export function wereadStatus(appDb: string): WereadState {
  if (savedApiKey(appDb)) {
    const status = importStatus(appDb);
    return {
      state: status.requiresConfirmation ? "pending" : status.failure === "auth" || status.failure === "permission" ? "expired" : status.failure ? "error" : "ok",
      requiresConfirmation: status.requiresConfirmation, running: status.running,
      paused: status.paused, canRetry: status.failure === "upgrade",
      message: status.message, lastSyncAt: status.lastSuccessAt,
      matchedBooks: status.completed, newBookmarks: status.records,
    };
  }
  const db = openWereadDb(appDb);
  try {
    const row = db.prepare("SELECT * FROM weread_state WHERE id = 1").get() as
      | {
          state: WereadStateKind;
          message: string;
          last_sync_at: string | null;
          matched_books: number;
          new_bookmarks: number;
        }
      | undefined;
    if (row === undefined) {
      const configured = isConfigured(appDb, "weread", "cookie", "WEREAD_COOKIE");
      return {
        state: configured ? "ok" : "unconfigured",
        message: configured ? "尚未同步" : "未配置微信读书凭据",
        lastSyncAt: null,
        matchedBooks: 0,
        newBookmarks: 0,
      };
    }
    return {
      state: row.state,
      message: row.message,
      lastSyncAt: row.last_sync_at,
      matchedBooks: row.matched_books,
      newBookmarks: row.new_bookmarks,
    };
  } finally {
    db.close();
  }
}

function saveState(appDb: string, s: WereadState): void {
  const db = openWereadDb(appDb);
  try {
    db.prepare(
      `INSERT OR REPLACE INTO weread_state
       (id, state, message, last_sync_at, matched_books, new_bookmarks)
       VALUES (1, ?, ?, ?, ?, ?)`
    ).run(s.state, s.message, s.lastSyncAt, s.matchedBooks, s.newBookmarks);
  } finally {
    db.close();
  }
}

const BLOCK_START = "<!-- workasis:weread:start -->";
const BLOCK_END = "<!-- workasis:weread:end -->";
const BLOCK_RE = /<!-- workasis:weread:start -->\n?([\s\S]*?)<!-- workasis:weread:end -->/;

function bookmarkLine(b: WereadBookmark): string {
  return `- ${b.markText}${b.chapter ? `（${b.chapter}）` : ""}`;
}

/**
 * 划线只追加:正文/区块已有内容一律不动,新划线(按原文去重)
 * 追加进 workasis:weread 区块;区块缺失时在文末补建。
 */
export function appendBookmarks(raw: string, bookmarks: WereadBookmark[]): string {
  if (bookmarks.length === 0) return raw;
  const m = BLOCK_RE.exec(raw);
  const existing = m?.[1] ?? "";
  const seen = new Set(
    existing
      .split("\n")
      .map((l) => l.replace(/^-\s*/, "").trim())
      .filter((l) => l !== "")
  );
  const fresh = bookmarks.filter(
    (b) => ![...seen].some((l) => l === b.markText || l.startsWith(`${b.markText}（`))
  );
  // 批内也去重(同一划线 weread 可能重复返回)
  const added = new Set<string>();
  const unique = fresh.filter((b) => {
    if (added.has(b.markText)) return false;
    added.add(b.markText);
    return true;
  });
  if (unique.length === 0) return raw;
  const lines = unique.map(bookmarkLine).join("\n") + "\n";
  if (m) {
    return raw.replace(BLOCK_RE, `${BLOCK_START}\n${existing.trimEnd()}\n${lines}${BLOCK_END}`);
  }
  const base = raw.replace(/\n+$/, "");
  return `${base}\n\n## 划线素材\n\n${BLOCK_START}\n${lines}${BLOCK_END}\n`;
}

export interface WereadSyncOptions {
  manualRetry?: boolean;
  cookie?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export interface WereadSyncResult {
  state: WereadStateKind;
  matchedBooks: number;
  newBookmarks: number;
  message: string;
}

/** 全量同步一次;状态落 weread_state(状态灯数据源)。 */
export async function syncWeread(
  store: VaultStore,
  appDb: string,
  options: WereadSyncOptions = {}
): Promise<WereadSyncResult> {
  if (savedApiKey(appDb)) {
    await runImport(store, appDb, options);
    return wereadStatus(appDb);
  }
  return withWereadLock(appDb, () => syncCookieWeread(store, appDb, options));
}

async function syncCookieWeread(store: VaultStore, appDb: string, options: WereadSyncOptions): Promise<WereadSyncResult> {
  const cookie =
    options.cookie ?? resolveString(appDb, "weread", "cookie", "WEREAD_COOKIE");
  const now = options.now ?? (() => new Date());
  const finish = (r: WereadSyncResult): WereadSyncResult => {
    saveState(appDb, {
      state: r.state,
      message: r.message,
      lastSyncAt: r.state === "ok" ? now().toISOString() : (wereadStatus(appDb).lastSyncAt),
      matchedBooks: r.matchedBooks,
      newBookmarks: r.newBookmarks,
    });
    return r;
  };

  if (cookie.trim() === "") {
    return finish({
      state: "unconfigured",
      matchedBooks: 0,
      newBookmarks: 0,
      message: "未配置微信读书凭据",
    });
  }

  try {
    const fetchImpl = options.fetchImpl ?? fetch;
    // 登录态随响应 set-cookie 轮换:即时更新本次会话 + 写回凭据存储(续期)
    const jar = { cookie };
    const onSetCookie = (setCookies: string[]) => {
      const next = mergeRefreshedCookies(jar.cookie, setCookies);
      if (next !== null) {
        jar.cookie = next;
        setCredential(appDb, "weread", { cookie: next });
      }
    };
    const notebooks = await listNotebooks(jar.cookie, fetchImpl, onSetCookie);
    const books = await listBooks(store);
    let matchedBooks = 0;
    let newBookmarks = 0;

    for (const book of books) {
      const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
      const candidates = notebooks.filter((n) => book.wereadBookId ? n.bookId === book.wereadBookId :
        !!book.author && !!n.author && normalize(n.title) === normalize(book.title) && normalize(n.author) === normalize(book.author));
      const nb = candidates.length === 1 ? candidates[0] : undefined;
      if (nb === undefined) continue;
      if (books.some((other) => other.rel !== book.rel && other.wereadBookId === nb.bookId)) continue;
      if (!book.wereadBookId && books.filter((b) => !b.wereadBookId && normalize(b.title) === normalize(book.title) && normalize(b.author ?? "") === normalize(book.author ?? "")).length !== 1) continue;
      matchedBooks++;

      const info = await getReadInfo(jar.cookie, nb.bookId, fetchImpl, onSetCookie);
      const patch: Record<string, unknown> = { wereadBookId: nb.bookId };
      if (info.progress !== null && info.progress !== book.progress) {
        patch.progress = info.progress;
      }
      if (info.finished && book.status !== "done") {
        patch.status = "done";
      } else if (!info.finished && book.status === "want" && (info.progress ?? 0) > 0) {
        patch.status = "reading";
      }
      const { withMilestones } = await import("../achievements/milestones");
      await withMilestones(store, () => store.updateFrontmatter(book.rel, (fm) => Object.assign(fm, patch), { mustExist: true }));
      book.wereadBookId = nb.bookId;

      const marks = await getBookmarks(jar.cookie, nb.bookId, fetchImpl, onSetCookie);
      const rel = book.rel;
      await store.updateText(rel, (raw) => {
        if (!raw.trim()) throw new Error("书籍已移除");
        const next = appendBookmarks(raw, marks);
        if (next !== raw) newBookmarks += marks.length;
        return next;
      });
    }

    await (await import("../library/progress-runtime")).notifyLibraryProgress(store);
    return finish({
      state: "ok",
      matchedBooks,
      newBookmarks,
      message: `同步成功:${matchedBooks} 本书`,
    });
  } catch (err) {
    if (err instanceof WereadAuthError) {
      return finish({
        state: "expired",
        matchedBooks: 0,
        newBookmarks: 0,
        message: WEREAD_RECONFIG_GUIDE,
      });
    }
    return finish({
      state: "error",
      matchedBooks: 0,
      newBookmarks: 0,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** 懒同步入口:距上次成功超过 intervalHours(默认 6h)才真正拉取。 */
export async function syncWereadIfDue(
  store: VaultStore,
  appDb: string,
  options: WereadSyncOptions = {}
): Promise<WereadSyncResult | null> {
  if (savedApiKey(appDb)) {
    if (!isDue(appDb, (options.now ?? (() => new Date()))())) return null;
    return syncWeread(store, appDb, options);
  }
  const intervalH = Number(process.env.WEREAD_SYNC_INTERVAL_H ?? 6);
  const last = wereadStatus(appDb).lastSyncAt;
  const now = (options.now ?? (() => new Date()))();
  if (last !== null && now.getTime() - new Date(last).getTime() < intervalH * 3600_000) {
    return null;
  }
  return syncWeread(store, appDb, options);
}
