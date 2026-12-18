import "server-only";
import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { getCredential } from "@/lib/settings/credentials";
import { bookRel, listBooks, type Book } from "@/lib/library/library";
import { serializeFrontmatter } from "@/lib/vault/frontmatter";
import type { VaultStore } from "@/lib/vault/store";
import { array, gatewayClient, ImportError, object, parseShelfBooks, seconds, text, upgradeNotice, type Failure, type ShelfBook } from "./gateway";

export const SYNC_INTERVAL = 30 * 60_000;
type State = {
  setupCredential?: string;
  setupAt: string | null; baseline: Record<string, number>; pending: string[];
  lastAttemptAt: string | null; lastSuccessAt: string | null; nextAttemptAt: string | null;
  failures: number; paused: string | null; failure: Failure | null; message: string;
  /** Latest upstream version mentioned by a non-blocking upgrade_info notice. */
  notice?: string;
  imported: number; completed: number; total: number; records: number;
};
type Snapshot = { token: string; at: number; credential: string; books: ShelfBook[] };
const empty = (): State => ({ setupAt: null, baseline: {}, pending: [], lastAttemptAt: null, lastSuccessAt: null, nextAttemptAt: null, failures: 0, paused: null, failure: null, message: "请先选择首次导入的书籍。", imported: 0, completed: 0, total: 0, records: 0 });
function dbRead<T>(dbPath: string, name: string): T | null {
  return database(dbPath, (db) => {
    const row = db.prepare("SELECT data FROM weread_import WHERE name = ?").get(name) as { data: string } | undefined;
    return row ? JSON.parse(row.data) as T : null;
  });
}
function dbWrite(dbPath: string, name: string, value: unknown) {
  database(dbPath, (db) => db.prepare("INSERT OR REPLACE INTO weread_import VALUES (?, ?)").run(name, JSON.stringify(value)));
}
function database<T>(dbPath: string, fn: (db: Database.Database) => T): T {
  mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = new Database(dbPath);
  try {
    db.pragma("journal_mode = WAL");
    db.exec("CREATE TABLE IF NOT EXISTS weread_import (name TEXT PRIMARY KEY, data TEXT NOT NULL)");
    return fn(db);
  } finally { db.close(); }
}
export function savedApiKey(db: string): string { return text(getCredential(db, "weread-api-key")?.key); }
const fingerprint = (key: string) => createHash("sha256").update(key).digest("hex");
// Shared across instrumentation and route bundles within one Node process; not a distributed lock.
const shared = globalThis as typeof globalThis & { workasisWereadLocks?: Set<string> };
const locks = shared.workasisWereadLocks ??= new Set<string>();
export async function withWereadLock<T>(db: string, fn: () => Promise<T>): Promise<T> {
  const id = path.resolve(db);
  if (locks.has(id)) throw new Error("微信读书导入或同步正在进行，请稍后再试。");
  locks.add(id);
  try { return await fn(); } finally { locks.delete(id); }
}
export function importStatus(db: string) {
  const state = dbRead<State>(db, "state") ?? empty();
  const key = savedApiKey(db);
  const requiresConfirmation = !!key && (!state.setupAt || state.setupCredential !== fingerprint(key));
  const { baseline: _baseline, setupCredential: _credential, paused, ...visible } = state;
  return { ...visible, message: requiresConfirmation && state.setupAt ? "凭据已变更或旧基线未绑定，请重新加载书架并确认；确认前不会同步。" : state.message, requiresConfirmation, pending: state.pending.length, configured: !!key, paused: !!paused, running: locks.has(path.resolve(db)) };
}
export function isDue(db: string, now = new Date()): boolean {
  const state = dbRead<State>(db, "state");
  const key = savedApiKey(db);
  if (!state?.setupAt || !key || locks.has(path.resolve(db))) return false;
  if (state.setupCredential !== fingerprint(key)) return false;
  if (state.paused && (state.paused === "upgrade" || state.paused === fingerprint(key))) return false;
  if (state.paused) return true;
  return !state.nextAttemptAt || Date.parse(state.nextAttemptAt) <= now.getTime();
}
export function readThisYear(time: number, now = new Date()): boolean {
  const year = new Date(now.getTime() + 8 * 3600_000).getUTCFullYear();
  return time * 1000 >= Date.UTC(year, 0, 1) - 8 * 3600_000 && time * 1000 <= now.getTime();
}
const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase().replace(/\s+/gu, "").trim();
export function identify(remote: ShelfBook, local: Book[], shelf: ShelfBook[]) {
  const mapped = local.filter((b) => b.wereadBookId === remote.bookId);
  if (mapped.length === 1) return { state: "imported" as const, book: mapped[0] };
  if (mapped.length > 1 || !normalize(remote.title) || !normalize(remote.author)) return { state: "ambiguous" as const };
  const sameTitle = local.filter((b) => normalize(b.title) === normalize(remote.title));
  // A filename suffix may be a collision counter, not part of the source title.
  // Never strip it for linking: genuine numbered titles must remain distinct.
  const possibleCollision = local.some((b) => {
    const suffix = /^(.*)-([2-9]|[1-9]\d+)$/.exec(normalize(b.title));
    return suffix?.[1] === normalize(remote.title) && (!b.author || normalize(b.author) === normalize(remote.author));
  });
  if (possibleCollision) return { state: "ambiguous" as const };
  const candidates = sameTitle.filter((b) => !b.wereadBookId && normalize(b.author ?? "") === normalize(remote.author));
  const remoteMatches = shelf.filter((b) => normalize(b.title) === normalize(remote.title) && normalize(b.author) === normalize(remote.author));
  if (remoteMatches.length > 1 || candidates.length > 1 || sameTitle.some((b) => !b.author || (b.wereadBookId && normalize(b.author) === normalize(remote.author)))) return { state: "ambiguous" as const };
  if (candidates.length === 1) return { state: "link" as const, book: candidates[0] };
  return { state: "new" as const };
}
export async function previewImport(store: VaultStore, db: string, fetchImpl = fetch, now = new Date()) {
  const key = savedApiKey(db);
  if (!key) throw new ImportError("unconfigured");
  const books = await gatewayClient(key, fetchImpl).shelf();
  const local = await listBooks(store);
  const token = randomUUID();
  dbWrite(db, `preview:${token}`, { token, at: now.getTime(), credential: fingerprint(key), books } satisfies Snapshot);
  database(db, (conn) => conn.prepare("DELETE FROM weread_import WHERE name LIKE 'preview:%' AND json_extract(data, '$.at') < ?").run(now.getTime() - 3600_000));
  return { token, books: books.map((b) => ({ ...b, identity: identify(b, local, books).state, thisYear: readThisYear(b.readUpdateTime, now) })) };
}

export function mergeRemoteRecords(raw: string, kind: "highlights" | "thoughts", items: Record<string, unknown>[]): { raw: string; changed: number } {
  let changed = 0;
  const start = `<!-- workasis:weread-${kind}:start -->`, end = `<!-- workasis:weread-${kind}:end -->`;
  const re = new RegExp(`${start}([\\s\\S]*?)${end}`);
  let section = re.exec(raw)?.[1] ?? "\n";
  for (const item of items) {
    const id = text(kind === "highlights" ? item.bookmarkId : item.reviewId);
    if (!id) throw new ImportError("response");
    const content = text(kind === "highlights" ? item.markText : item.content);
    const abstract = kind === "thoughts" ? text(item.abstract) : "";
    // Hex IDs and quoted text keep remote content from impersonating managed delimiters.
    const encoded = Buffer.from(id).toString("hex");
    const a = `<!-- wr:${encoded}:start -->`, z = `<!-- wr:${encoded}:end -->`;
    const quote = (s: string) => s.replace(/<!--/g, "&lt;!--").split("\n").map((l) => `> ${l}`).join("\n");
    const record = `${a}\n${abstract ? `${quote(abstract)}\n\n` : ""}${quote(content)}\n${z}`;
    const recordRe = new RegExp(`${a}[\\s\\S]*?${z}`);
    const existing = recordRe.exec(section)?.[0];
    if (existing === record) continue;
    changed++;
    section = existing ? section.replace(recordRe, () => record) : `${section.trimEnd()}\n\n${record}\n`;
  }
  if (!changed) return { raw, changed };
  const block = `${start}${section}${end}`;
  return { raw: re.test(raw) ? raw.replace(re, () => block) : `${raw.trimEnd()}\n\n## 微信读书${kind === "highlights" ? "划线" : "想法与点评"}\n\n${block}\n`, changed };
}

export async function runImport(store: VaultStore, db: string, options: { selection?: { token: string; ids: string[] }; manualRetry?: boolean; fetchImpl?: typeof fetch; now?: () => Date } = {}) {
  return withWereadLock(db, async () => {
    const now = options.now ?? (() => new Date());
    const state = dbRead<State>(db, "state") ?? empty();
    const key = savedApiKey(db);
    if (!key) throw new ImportError("unconfigured");
    const needsBaseline = !state.setupAt || state.setupCredential !== fingerprint(key);
    if (needsBaseline && !options.selection) return importStatus(db);
    if (state.paused === fingerprint(key) || (state.paused === "upgrade" && !options.manualRetry && !options.selection)) return importStatus(db);
    const client = gatewayClient(key, options.fetchImpl);
    const save = () => dbWrite(db, "state", state);
    state.lastAttemptAt = now().toISOString(); state.completed = 0; state.imported = 0; state.records = 0; state.total = 0;
    state.failure = null; state.paused = null; state.message = "正在同步";
    state.nextAttemptAt = new Date(now().getTime() + 60_000).toISOString(); save();
    try {
      let shelf: ShelfBook[];
      if (options.selection) {
        const snapshot = dbRead<Snapshot>(db, `preview:${options.selection.token}`);
        if (!snapshot || now().getTime() - snapshot.at > 3600_000 || snapshot.credential !== fingerprint(key)) throw new Error("书架预览已失效，请重新加载后确认。");
        shelf = snapshot.books;
        if (options.selection.ids.some((id) => !shelf.some((b) => b.bookId === id))) throw new Error("所选书籍不在本次书架中。");
      } else {
        const data = await client.call("/shelf/sync");
        const latest = upgradeNotice(data);
        if (latest) { state.notice = latest; state.message = `正在同步（官方提示可升级到 ${latest}）`; save(); }
        if (data.hasMore === 1 || data.hasMore === true) throw new ImportError("response");
        shelf = parseShelfBooks(data);
      }
      let local = await listBooks(store);
      state.pending = state.pending.filter((id) => local.some((b) => b.wereadBookId === id));
      const selected = new Set(options.selection?.ids ?? []);
      const setupSeconds = state.setupAt ? Date.parse(state.setupAt) / 1000 : Infinity;
      const targets = shelf.filter((b) => selected.has(b.bookId) || (!options.selection && (
        identify(b, local, shelf).state === "imported" || state.pending.includes(b.bookId) ||
        !Object.hasOwn(state.baseline, b.bookId) || (b.readUpdateTime <= now().getTime() / 1000 && b.readUpdateTime > setupSeconds && b.readUpdateTime > state.baseline[b.bookId])
      )));
      if (options.selection && targets.some((b) => identify(b, local, shelf).state === "ambiguous")) throw new Error("部分书籍暂无法确认，请重新加载书架。");
      if (needsBaseline) state.pending = [];
      // Establish identities before enabling the baseline. Supplementation may fail independently.
      for (const remote of targets) {
        const match = identify(remote, local, shelf);
        if (match.state === "ambiguous") continue;
        let rel = match.book?.rel;
        if (!rel) {
          rel = await store.writeTextUnique(bookRel(remote.title), serializeFrontmatter({ wereadBookId: remote.bookId, author: remote.author, cover: remote.cover, status: "want", wereadPending: true }, "\n"));
          state.imported++;
        } else {
          await store.updateFrontmatter(rel, (fm) => { fm.wereadBookId = remote.bookId; fm.wereadPending = true; }, { mustExist: true });
        }
        if (!state.pending.includes(remote.bookId)) state.pending.push(remote.bookId);
        local = await listBooks(store);
        save();
      }
      if (needsBaseline) {
        state.setupAt = now().toISOString();
        state.setupCredential = fingerprint(key);
        state.lastSuccessAt = null;
        state.failures = 0;
        state.baseline = Object.fromEntries(shelf.map((b) => [b.bookId, b.readUpdateTime]));
      } else {
        for (const remote of shelf) if (!Object.hasOwn(state.baseline, remote.bookId) && identify(remote, local, shelf).state === "imported") state.baseline[remote.bookId] = remote.readUpdateTime;
      }
      save();
      // Include mapped books removed from the shelf; removal never deletes retained local data.
      const work = local.filter((b) => b.wereadBookId && local.filter((other) => other.wereadBookId === b.wereadBookId).length === 1 && (!options.selection || selected.has(b.wereadBookId) || state.pending.includes(b.wereadBookId)));
      state.total = work.length; save();
      let failure: ImportError | null = null;
      for (const book of work) {
        const bookId = book.wereadBookId!;
        if (!state.pending.includes(bookId)) state.pending.push(bookId);
        await store.updateFrontmatter(book.rel, (fm) => {
          fm.wereadPending = true;
          const lastRead = seconds(shelf.find((remote) => remote.bookId === bookId)?.readUpdateTime) * 1000;
          const previous = typeof fm.lastReadAt === "string" ? Date.parse(fm.lastReadAt) : NaN;
          if (lastRead > 0 && lastRead <= now().getTime() && (!Number.isFinite(previous) || lastRead > previous)) {
            fm.lastReadAt = new Date(lastRead).toISOString();
          }
        }, { mustExist: true });
        save();
        try {
          const info = await client.call("/book/info", { bookId });
          await store.updateFrontmatter(book.rel, (fm) => {
            for (const field of ["author", "cover", "publisher", "publishTime", "isbn"]) if (!fm[field] && text(info[field])) fm[field] = text(info[field]);
            const year = /^(\d{4})/.exec(text(info.publishTime));
            if (!fm.year && year) fm.year = Number(year[1]);
          }, { mustExist: true });
          const progress = object((await client.call("/book/getprogress", { bookId })).book);
          if (typeof progress.progress !== "number" || !Number.isInteger(progress.progress) || progress.progress < 0 || progress.progress > 100) throw new ImportError("response");
          const { withMilestones } = await import("../achievements/milestones");
          await withMilestones(store, () => store.updateFrontmatter(book.rel, (fm) => {
            fm.progress = progress.progress;
            fm.status = progress.progress === 100 || shelf.find((b) => b.bookId === bookId)?.finishReading ? "done" : (Number(progress.progress) > 0 || progress.isStartReading === 1 || progress.isStartReading === true) ? "reading" : "want";
            const finish = seconds(progress.finishTime);
            if (!fm.finished && fm.status === "done" && finish && finish * 1000 <= now().getTime()) fm.finished = new Date(finish * 1000 + 8 * 3600_000).toISOString().slice(0, 10);
          }, { mustExist: true }));
          const writeRecords = async (kind: "highlights" | "thoughts", items: Record<string, unknown>[]) => {
            await store.updateText(book.rel, (raw) => {
              if (!raw.trim()) throw new Error("书籍已移除");
              const result = mergeRemoteRecords(raw, kind, items);
              state.records += result.changed;
              return result.raw;
            });
            save();
          };
          const highlights = await client.call("/book/bookmarklist", { bookId });
          await writeRecords("highlights", array(highlights.updated));
          await client.reviews(bookId, (items) => writeRecords("thoughts", items));
          await store.updateFrontmatter(book.rel, (fm) => { delete fm.wereadPending; }, { mustExist: true });
          state.pending = state.pending.filter((id) => id !== bookId);
          state.completed++; save();
        } catch (error) {
          failure = error instanceof ImportError ? error : new ImportError("service");
          if (["auth", "permission", "upgrade", "rate-limit"].includes(failure.kind)) break;
        }
      }
      if (failure) throw failure;
      await (await import("../library/progress-runtime")).notifyLibraryProgress(store);
      state.failure = null; state.failures = 0; state.lastSuccessAt = now().toISOString();
      state.nextAttemptAt = new Date(now().getTime() + SYNC_INTERVAL).toISOString();
      state.message = `同步完成：新增 ${state.imported} 本，补全 ${state.completed}/${state.total} 本，更新 ${state.records} 条笔记。${state.notice ? `官方提示可升级到 ${state.notice}，服务端更新后自动使用。` : ""}`;
      save();
    } catch (error) {
      const failure = error instanceof ImportError ? error : new ImportError("service");
      state.failure = failure.kind; state.failures++;
      state.message = error instanceof ImportError ? error.message : "导入未完成，请重新加载书架或稍后重试；已保存的书籍与笔记保留。";
      if (["auth", "permission"].includes(failure.kind)) state.paused = fingerprint(key);
      if (failure.kind === "upgrade") state.paused = "upgrade";
      state.nextAttemptAt = new Date(now().getTime() + Math.min(6 * 3600_000, 60_000 * 2 ** Math.min(state.failures - 1, 9))).toISOString();
      save();
    }
    return importStatus(db);
  });
}
