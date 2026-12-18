import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, rename } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { tmpdir } from "node:os";
vi.mock("server-only", () => ({}));
import { VaultStore } from "@/lib/vault/store";
import { bookRel, createBook, listBooks, readBook, saveReview } from "@/lib/library/library";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { getCredential, setCredential } from "@/lib/settings/credentials";
import { identify, importStatus, isDue, mergeRemoteRecords, previewImport, readThisYear, runImport, SYNC_INTERVAL, withWereadLock } from "@/lib/weread/import";
import { gatewayClient, type ShelfBook } from "@/lib/weread/gateway";
import { syncWeread, wereadStatus } from "@/lib/weread/sync";
import { schedulerTick } from "@/lib/weread/scheduler";
import { upsertGoal } from "@/lib/goals/goals";
import { listAchievements } from "@/lib/achievements/achievements";

let root: string, db: string, store: VaultStore;
const time = new Date("2026-09-10T02:00:00Z");
const remote = (bookId: string, readUpdateTime = 0): ShelfBook => ({ bookId, title: `Book ${bookId}`, author: "Author", cover: "https://example.com/cover.jpg", readUpdateTime, finishReading: false });
let shelf: ShelfBook[], failApi: string, failId: string, httpStatus: number, progress: number;
let calls: Record<string, unknown>[];
const fetcher: typeof fetch = async (_url, init) => {
  expect(String(_url)).toBe("https://i.weread.qq.com/api/agent/gateway");
  expect(init?.redirect).toBe("error");
  expect(init?.headers).toMatchObject({ Authorization: "Bearer wrk-test" });
  const body = JSON.parse(String(init?.body)); calls.push(body);
  expect(body.skill_version).toBe("1.0.6"); expect(body.params).toBeUndefined();
  if (body.api_name === failApi && (!failId || body.bookId === failId || body.bookid === failId)) return Response.json({}, { status: httpStatus });
  switch (body.api_name) {
    case "/shelf/sync": return Response.json({ books: shelf.map((book) => ({ ...book, finishReading: book.finishReading ? 1 : 0 })), albums: [{ albumId: "ignore" }], mp: { title: "ignore" } });
    case "/book/info": return Response.json({ author: "Remote Author", cover: "https://remote.test/cover", publisher: "Publisher", publishTime: "2020-01-01", isbn: "123" });
    case "/book/getprogress": return Response.json({ book: { progress } });
    case "/book/bookmarklist": return Response.json({ updated: [{ bookmarkId: "h1", markText: "Highlight" }] });
    case "/review/list/mine": return Response.json(body.synckey === 0 ? { reviews: [{ review: { reviewId: "r1", content: "Thought", abstract: "Quote" } }], hasMore: 1, synckey: 22 } : { reviews: [{ review: { reviewId: "r2", content: "Review" } }], hasMore: 0, synckey: 23 });
    default: throw new Error("Unexpected request");
  }
};
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "weread-import-"));
  db = path.join(root, "app.db"); store = new VaultStore(path.join(root, "vault"));
  setCredential(db, "weread-api-key", { key: "wrk-test" });
  shelf = [remote("a", time.getTime() / 1000 - 3600), remote("old", 1600000000), remote("unread")];
  failApi = ""; failId = ""; httpStatus = 503; progress = 1; calls = [];
});
afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });
async function confirm(ids: string[]) {
  const preview = await previewImport(store, db, fetcher, time);
  return runImport(store, db, { selection: { token: preview.token, ids }, fetchImpl: fetcher, now: () => time });
}
describe("confirmed shelf import", () => {
  it("persists library goal milestones from imported reading progress", async () => {
    await upsertGoal(store, { title: "Reading", year: 2026, status: "active", metric: { source: "library", target: 4 } });
    await confirm(["a"]);
    progress = 100;
    await runImport(store, db, { fetchImpl: fetcher, now: () => time });
    expect((await listAchievements(store)).achievements.map(a => a.milestone?.threshold)).toEqual([25]);
  });
  it("exposes confirmation requirements instead of claiming an uninitialized account is synced", () => {
    expect(wereadStatus(db)).toMatchObject({ requiresConfirmation: true });
    expect(wereadStatus(db).state).not.toBe("ok");
  });
  it("persists recent reading and refreshes it even when book supplementation fails", async () => {
    await confirm(["a"]);
    expect(await readBook(store, "Book a")).toHaveProperty("lastReadAt", "2026-09-10T01:00:00.000Z");
    shelf[0].readUpdateTime = time.getTime() / 1000;
    failApi = "/book/info";
    await runImport(store, db, { fetchImpl: fetcher, now: () => time });
    expect(await readBook(store, "Book a")).toHaveProperty("lastReadAt", "2026-09-10T02:00:00.000Z");
    for (const timestamp of [0, time.getTime() / 1000 + 1, time.getTime() / 1000 - 7200]) {
      shelf[0].readUpdateTime = timestamp;
      await runImport(store, db, { fetchImpl: fetcher, now: () => time });
      expect(await readBook(store, "Book a")).toHaveProperty("lastReadAt", "2026-09-10T02:00:00.000Z");
    }
    shelf = [];
    await runImport(store, db, { fetchImpl: fetcher, now: () => time });
    expect(await readBook(store, "Book a")).toHaveProperty("lastReadAt", "2026-09-10T02:00:00.000Z");
  });
  it("captures a reliable finish date when the shelf marks a partially progressed book finished", async () => {
    shelf[0].finishReading = true;
    await confirm(["a"]);
    const withFinish: typeof fetch = (url, init) => String(init?.body).includes("/book/getprogress")
      ? Promise.resolve(Response.json({ book: { progress: 80, finishTime: Date.parse("2026-01-01T17:00:00Z") / 1000 } })) : fetcher(url, init);
    await runImport(store, db, { fetchImpl: withFinish, now: () => time });
    expect(await readBook(store, "Book a")).toMatchObject({ status: "done", finished: "2026-01-02" });
  });
  it("keeps each imported quote and comment together, including multiline text", async () => {
    await confirm(["a"]);
    expect((await readBook(store, "Book a"))?.bookmarks).toEqual(["Highlight", "Quote\n\nThought", "Review"]);
    await store.updateText(bookRel("Book a"), (raw) => mergeRemoteRecords(raw, "thoughts", [
      { reviewId: "r1", abstract: "Quote line one\nQuote line two", content: "Comment line one\n\nComment line two" },
    ]).raw);
    await saveReview(store, "Book a", "Local review");
    expect((await readBook(store, "Book a"))?.bookmarks).toEqual([
      "Highlight", "Quote line one\nQuote line two\n\nComment line one\n\nComment line two", "Review",
    ]);
    expect((await readBook(store, "Book a"))?.bookmarkDetails).toEqual([
      { quote: "Highlight" },
      { quote: "Quote line one\nQuote line two", comment: "Comment line one\n\nComment line two" },
      { quote: "", comment: "Review" },
    ]);
  });
  it.each([false, true])("treats suffix-only and base-plus-suffix legacy matches as ambiguous (base=%s)", async (base) => {
    if (base) await createBook(store, { title: "Book a", author: "Author" });
    await createBook(store, { title: "Book a-2", author: "Author" });
    expect(identify(shelf[0], await listBooks(store), shelf).state).toBe("ambiguous");
    await confirm(["a"]);
    expect(importStatus(db).setupAt).toBeNull();
    expect(await listBooks(store)).toHaveLength(base ? 2 : 1);
    const numbered = { ...shelf[0], title: "Book a-2" };
    expect(identify(numbered, await listBooks(store), [numbered]).state).toBe("link");
  });
  it("never enables synchronization on preview, diagnostics or an unconfirmed manual sync", async () => {
    await previewImport(store, db, fetcher, time);
    expect(importStatus(db).setupAt).toBeNull(); expect(isDue(db, time)).toBe(false);
    calls = [];
    await runImport(store, db, { fetchImpl: fetcher });
    expect(calls).toHaveLength(0); expect(await listBooks(store)).toEqual([]);
  });
  it("imports selected books only, persists ID and baseline, interprets 1 as 1%, and does not backdate", async () => {
    const result = await confirm(["a"]);
    expect(result).toMatchObject({ imported: 1, completed: 1, pending: 0, failure: null, records: 3 });
    const books = await listBooks(store);
    expect(books).toHaveLength(1);
    expect(books[0]).toMatchObject({ wereadBookId: "a", status: "reading", progress: 1 });
    expect(books[0].started).toBeUndefined(); expect(books[0].finished).toBeUndefined();
    expect(calls.filter((b) => b.api_name === "/review/list/mine").map((b) => [b.bookid, b.synckey])).toEqual([["a", 0], ["a", 22]]);
  });
  it("imports new IDs and old books read after setup, never old timestamps alone", async () => {
    await confirm([]);
    await runImport(store, db, { fetchImpl: fetcher, now: () => time });
    expect(await listBooks(store)).toHaveLength(0);
    shelf.push(remote("new"));
    shelf[1].readUpdateTime = time.getTime() / 1000 + 10;
    progress = 0;
    await runImport(store, db, { fetchImpl: fetcher, now: () => new Date(time.getTime() + 60_000) });
    expect((await listBooks(store)).map((b) => b.wereadBookId).sort()).toEqual(["new", "old"]);
    expect((await readBook(store, "Book new"))?.status).toBe("want");
  });
  it("deduplicates by ID after rename and considers a removed local file selectable again", async () => {
    await confirm(["a"]);
    await rename(path.join(root, "vault", bookRel("Book a")), path.join(root, "vault", bookRel("Renamed")));
    await runImport(store, db, { fetchImpl: fetcher, now: () => time });
    expect(await listBooks(store)).toHaveLength(1);
    expect((await previewImport(store, db, fetcher, time)).books[0].identity).toBe("imported");
    await store.deleteFile(bookRel("Renamed"));
    expect((await previewImport(store, db, fetcher, time)).books[0].identity).toBe("new");
  });
  it("links only unique normalized full title and author; disables ambiguous or missing authors", async () => {
    await createBook(store, { title: "ＢＯＯＫ a", author: " AUTHOR " });
    let local = await listBooks(store);
    expect(identify(shelf[0], local, shelf).state).toBe("link");
    await confirm(["a"]);
    expect(await listBooks(store)).toHaveLength(1);
    expect((await listBooks(store))[0].wereadBookId).toBe("a");
    const old = remote("old");
    await createBook(store, { title: old.title });
    local = await listBooks(store);
    expect(identify(old, local, shelf).state).toBe("ambiguous");
    expect(identify({ ...old, author: "" }, [], shelf).state).toBe("ambiguous");
    expect(identify({ ...old, title: "Book" }, local, shelf).state).toBe("new");
    expect(identify(old, [], [old, { ...old, bookId: "duplicate" }]).state).toBe("ambiguous");
  });
  it("preserves metadata, rating, goals, handwritten review, dates, and legacy sections", async () => {
    await createBook(store, { title: "Book a", author: "Author", cover: "local-cover", year: 1990, rating: 5, goal: "Goal", started: "2020-01-01", finished: "2020-02-01" });
    await saveReview(store, "Book a", "My notes\n\n## 划线素材\n\n<!-- workasis:weread:start -->\n- Legacy\n<!-- workasis:weread:end -->");
    progress = 100;
    await confirm(["a"]);
    const book = (await readBook(store, "Book a"))!;
    expect(book).toMatchObject({ author: "Author", cover: "local-cover", year: 1990, rating: 5, goal: "Goal", started: "2020-01-01", finished: "2020-02-01", status: "done" });
    expect(book.review).toBe("My notes");
    await saveReview(store, "Book a", "Edited local notes");
    const raw = await store.readFile(book.rel);
    expect(raw).toContain("Legacy"); expect(raw).toContain("Thought"); expect(raw).toContain("Highlight");
    expect(raw).toContain("Edited local notes");
    expect(parseFrontmatter(raw).data.publisher).toBe("Publisher");
  });
  it("never invents finished dates; fills a missing reliable finishTime in Shanghai time", async () => {
    progress = 100;
    await confirm(["a"]);
    expect((await readBook(store, "Book a"))?.finished).toBeUndefined();
    const withFinish: typeof fetch = (url, init) => String(init?.body).includes("/book/getprogress") ? Promise.resolve(Response.json({ book: { progress: 100, finishTime: Date.parse("2026-01-01T17:00:00Z") / 1000 } })) : fetcher(url, init);
    await runImport(store, db, { fetchImpl: withFinish, now: () => time });
    expect((await readBook(store, "Book a"))?.finished).toBe("2026-01-02");
  });
  it("keeps successful records and books on partial failure, then retries idempotently", async () => {
    failApi = "/review/list/mine"; failId = "a";
    const failed = await confirm(["a", "old"]);
    expect(failed).toMatchObject({ imported: 2, completed: 1, pending: 1, failure: "service", lastSuccessAt: null });
    expect(failed.setupAt).not.toBeNull();
    expect((await readBook(store, "Book a"))?.wereadPending).toBe(true);
    expect(await store.readFile(bookRel("Book a"))).toContain("Highlight");
    failApi = "";
    await runImport(store, db, { fetchImpl: fetcher, now: () => time });
    expect(await listBooks(store)).toHaveLength(2);
    expect(importStatus(db)).toMatchObject({ pending: 0, failure: null });
    const raw = await store.readFile(bookRel("Book a"));
    expect(raw.match(/Highlight/g)).toHaveLength(1);
    expect(raw.match(/Thought/g)).toHaveLength(1);
  });
  it("retains earlier review pages when a later page fails", async () => {
    const paged: typeof fetch = (url, init) => {
      const body = JSON.parse(String(init?.body));
      return body.api_name === "/review/list/mine" && body.synckey === 22 ? Promise.resolve(Response.json({}, { status: 503 })) : fetcher(url, init);
    };
    const preview = await previewImport(store, db, fetcher, time);
    await runImport(store, db, { selection: { token: preview.token, ids: ["a"] }, fetchImpl: paged, now: () => time });
    expect(await store.readFile(bookRel("Book a"))).toContain("Thought");
    expect(importStatus(db).pending).toBe(1);
  });
  it("shelf removal never deletes a mapped book or its retained notes", async () => {
    await confirm(["a"]); shelf = [];
    await runImport(store, db, { fetchImpl: fetcher, now: () => time });
    expect(await listBooks(store)).toHaveLength(1);
    expect(await store.readFile(bookRel("Book a"))).toContain("Thought");
  });
  it("serializes manual and scheduled work without duplicate creations", async () => {
    await confirm([]);
    let release!: () => void;
    const held = withWereadLock(db, () => new Promise<void>((resolve) => { release = resolve; }));
    expect(isDue(db, new Date(time.getTime() + SYNC_INTERVAL))).toBe(false);
    await expect(runImport(store, db, { fetchImpl: fetcher })).rejects.toThrow("正在进行");
    release(); await held;
  });
});
describe("scheduling and safe transport", () => {
  it("blocks changed keys and stale previews until a fresh baseline confirmation", async () => {
    await confirm(["a"]);
    const oldPreview = await previewImport(store, db, fetcher, time);
    const original = await store.readFile(bookRel("Book a"));
    setCredential(db, "weread-api-key", { key: "wrk-other" });
    const otherFetch = vi.fn<typeof fetch>(async (_url, init) => {
      expect(init?.headers).toMatchObject({ Authorization: "Bearer wrk-other" });
      return Response.json({ books: [remote("other")], albums: [] });
    });
    expect(isDue(db, new Date("2030-01-01"))).toBe(false);
    await runImport(store, db, { fetchImpl: otherFetch, manualRetry: true });
    expect(otherFetch).not.toHaveBeenCalled();
    await runImport(store, db, { selection: { token: oldPreview.token, ids: [] }, fetchImpl: otherFetch, now: () => time });
    expect(importStatus(db).requiresConfirmation).toBe(true);
    expect(await store.readFile(bookRel("Book a"))).toBe(original);
    const fresh = await previewImport(store, db, otherFetch, time);
    expect(importStatus(db).requiresConfirmation).toBe(true);
    await runImport(store, db, { selection: { token: fresh.token, ids: [] }, fetchImpl: otherFetch, now: () => time });
    expect(importStatus(db).requiresConfirmation).toBe(false);
    expect(await listBooks(store)).toHaveLength(1);
    expect(await store.readFile(bookRel("Book a"))).toBe(original);
    expect(isDue(db, new Date(time.getTime() + SYNC_INTERVAL))).toBe(true);
    const conn = new Database(db);
    const row = conn.prepare("SELECT data FROM weread_import WHERE name = 'state'").get() as { data: string };
    conn.close();
    expect(JSON.parse(row.data).baseline).toEqual({ other: 0 });
    expect(row.data).not.toContain("wrk-other");
    expect(JSON.stringify(importStatus(db))).not.toContain("setupCredential");
  });
  it("same key preserves setup; legacy unbound setup requires confirmation", async () => {
    await confirm([]);
    setCredential(db, "weread-api-key", { key: "wrk-test" });
    expect(importStatus(db).requiresConfirmation).toBe(false);
    const conn = new Database(db);
    conn.exec("UPDATE weread_import SET data = json_remove(data, '$.setupCredential') WHERE name = 'state'");
    conn.close();
    calls = [];
    await runImport(store, db, { fetchImpl: fetcher });
    expect(calls).toEqual([]);
    expect(isDue(db, new Date("2030-01-01"))).toBe(false);
    expect(importStatus(db).requiresConfirmation).toBe(true);
  });
  it("treats upgrade_info as a non-blocking notice and clears a legacy upgrade pause", async () => {
    await confirm([]);
    const notice = vi.fn<typeof fetch>(async (url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.api_name === "/shelf/sync") {
        return Response.json({ upgrade_info: { latest_version: "9.9.9" }, books: [], albums: [] });
      }
      return fetcher(url, init as RequestInit);
    });
    await runImport(store, db, { fetchImpl: notice, now: () => time });
    const status = importStatus(db);
    expect(status).toMatchObject({ paused: false, failure: null });
    expect(status.message).toContain("9.9.9");
    expect(isDue(db, new Date(time.getTime() + SYNC_INTERVAL))).toBe(true);
    // A paused="upgrade" row persisted by older versions must not block the
    // current non-blocking protocol.
    const raw = new Database(db);
    raw.prepare("UPDATE weread_import SET data = json_set(data, '$.paused', 'upgrade') WHERE name = 'state'").run();
    raw.close();
    expect(isDue(db, new Date("2030-01-01"))).toBe(false);
    // Blocked from automatic runs; a manual retry runs against the
    // non-blocking gateway and clears the legacy pause.
    await runImport(store, db, { fetchImpl: fetcher });
    expect(importStatus(db).paused).toBe(true);
    await runImport(store, db, { fetchImpl: fetcher, manualRetry: true, now: () => time });
    expect(importStatus(db)).toMatchObject({ paused: false, failure: null });
  });
  it("uses Shanghai year boundaries, rejects future reading timestamps", () => {
    const now = new Date("2025-12-31T16:00:01Z");
    expect(readThisYear(Date.parse("2025-12-31T16:00:00Z") / 1000, now)).toBe(true);
    expect(readThisYear(Date.parse("2025-12-31T15:59:59Z") / 1000, now)).toBe(false);
    expect(readThisYear(Date.parse("2025-12-31T16:00:02Z") / 1000, now)).toBe(false);
    expect(readThisYear(0, now)).toBe(false);
  });
  it("persists cadence and exponential failure backoff; manual sync bypasses cadence", async () => {
    await confirm([]);
    expect(isDue(db, new Date(time.getTime() + SYNC_INTERVAL - 1))).toBe(false);
    expect(isDue(db, new Date(time.getTime() + SYNC_INTERVAL))).toBe(true);
    failApi = "/shelf/sync";
    await runImport(store, db, { fetchImpl: fetcher, now: () => time });
    expect(importStatus(db).nextAttemptAt).toBe(new Date(time.getTime() + 60_000).toISOString());
    await runImport(store, db, { fetchImpl: fetcher, now: () => time });
    expect(importStatus(db).nextAttemptAt).toBe(new Date(time.getTime() + 120_000).toISOString());
  });
  it("pauses credential failures until key changes and never falls back to Cookie", async () => {
    setCredential(db, "weread", { cookie: "private-cookie" });
    await confirm([]); failApi = "/shelf/sync"; httpStatus = 401;
    await syncWeread(store, db, { fetchImpl: fetcher, now: () => time });
    expect(importStatus(db).failure).toBe("auth");
    expect(isDue(db, new Date("2030-01-01"))).toBe(false);
    expect(getCredential(db, "weread")?.cookie).toBe("private-cookie");
    setCredential(db, "weread-api-key", { key: "wrk-updated" });
    expect(isDue(db, time)).toBe(false);
    expect(importStatus(db).requiresConfirmation).toBe(true);
    expect(JSON.stringify(importStatus(db))).not.toContain("wrk-");
  });
  it("does not access the network at runtime before setup", async () => {
    vi.stubEnv("APP_DB_PATH", db); vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
    const spy = vi.fn(); vi.stubGlobal("fetch", spy);
    await schedulerTick(); expect(spy).not.toHaveBeenCalled();
  });
  it.each([[401, "auth"], [403, "permission"], [429, "rate-limit"], [503, "service"]])("classifies HTTP %s without leaking response text", async (status, kind) => {
    const client = gatewayClient("secret", async () => Response.json({ error: "secret body" }, { status: Number(status) }));
    await expect(client.shelf()).rejects.toMatchObject({ kind });
  });
  it("rejects pagination cycles after retaining each successful page", async () => {
    const client = gatewayClient("secret", async () => Response.json({ reviews: [{ review: { reviewId: "r", content: "x" } }], hasMore: 1, synckey: 0 }));
    const page = vi.fn(async () => {});
    await expect(client.reviews("b", page)).rejects.toMatchObject({ kind: "response" });
    expect(page).toHaveBeenCalledTimes(1);
  });
  it("updates remote edits by ID but retains absent records and handwritten text", () => {
    let raw = mergeRemoteRecords("Local notes", "thoughts", [{ reviewId: "r", content: "First" }, { reviewId: "retained", content: "Retained" }]).raw;
    raw = mergeRemoteRecords(raw, "thoughts", [{ reviewId: "r", content: "Edited $&\n<!-- workasis:weread-thoughts:end -->" }]).raw;
    expect(raw).not.toContain("First"); expect(raw).toContain("Edited $&"); expect(raw).toContain("Retained"); expect(raw).toContain("Local notes");
    expect(mergeRemoteRecords(raw, "thoughts", []).raw).toBe(raw);
  });
});
