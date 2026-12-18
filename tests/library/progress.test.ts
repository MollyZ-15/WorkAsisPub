import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { readLibrarySnapshot, previewLibraryProgress, confirmLibraryProgress, reconcileLibraryProgress, readLibraryProgress } from "@/lib/library/progress";
import { GET } from "@/app/api/library/progress/route";
import * as env from "@/lib/env";
let root: string, store: VaultStore;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "library-progress-")); store = new VaultStore(root); });
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
it("plans identities without writing or inventing dates", async () => {
  const rel = "Personal/Library/Dated.md";
  await store.updateText(rel, () => "---\nstatus: done\nfinished: 2026-09-03\n---\nReview\n");
  await store.updateText("Personal/Library/Undated.md", () => "---\nstatus: done\n---\n");
  const before = await store.readFile(rel);
  const snapshot = await readLibrarySnapshot(store, "2026-09-17");
  expect(snapshot.facts).toEqual([expect.objectContaining({ title: "Dated", date: "2026-09-03" })]);
  expect(snapshot.skipped).toContainEqual({ rel: "Personal/Library/Undated.md", reason: "undated" });
  expect(snapshot.identities).toHaveLength(2);
  expect(await store.readFile(rel)).toBe(before);
});
it("rejects a damaged source", async () => {
  await store.updateText("Personal/Library/Broken.md", () => "---\nstatus: [\n---\n");
  await expect(readLibrarySnapshot(store, "2026-09-17")).rejects.toThrow();
});
it("backfills a long Chinese book filename once and requires confirmation for date corrections and reversal", async () => {
  const goal = "Personal/Goals/2026/Read.md", book = `Personal/Library/${"\u4e66".repeat(60)}.md`;
  await store.updateText(goal, () => "---\nmetric: {source: library, target: 12}\n---\nKeep body\n");
  await store.updateText(book, () => "---\nstatus: done\nfinished: 2026-08-31\n---\n");
  const preview = await previewLibraryProgress(store, goal, "2026-09-17");
  expect(preview.after).toBe(1);
  expect((await readLibraryProgress(store)).binding).toBeNull();
  await confirmLibraryProgress(store, preview.token, "2026-09-17");
  await confirmLibraryProgress(store, preview.token, "2026-09-17");
  const id = (await readLibraryProgress(store)).records[0].id;
  expect((await reconcileLibraryProgress(store, "2026-09-17")).records).toHaveLength(1);
  const versions = await store.listFiles(".workasis-backups");
  await reconcileLibraryProgress(store, "2026-09-17");
  expect(await store.listFiles(".workasis-backups")).toEqual(versions);
  await store.updateFrontmatter(book, fm => { fm.finished = "2026-09-02"; });
  const pending = await reconcileLibraryProgress(store, "2026-09-17");
  expect(pending.pending).toBe(1);
  expect(await store.listFiles(".workasis-backups")).toHaveLength(versions.length + 1);
  expect(pending.records[0].date).toBe("2026-08-31");
  const correction = await previewLibraryProgress(store, goal, "2026-09-17");
  expect(correction.updates).toHaveLength(1);
  await confirmLibraryProgress(store, correction.token, "2026-09-17");
  expect((await readLibraryProgress(store)).records[0]).toMatchObject({ id, date: "2026-09-02", effective: true });
  await store.updateFrontmatter(book, fm => { fm.status = "reading"; });
  expect((await reconcileLibraryProgress(store, "2026-09-17")).records[0].effective).toBe(true);
  const reversal = await previewLibraryProgress(store, goal, "2026-09-17");
  expect(reversal.retirements).toHaveLength(1);
  await confirmLibraryProgress(store, reversal.token, "2026-09-17");
  expect((await readLibraryProgress(store)).records[0]).toMatchObject({ id, effective: false });
});
it("retains successful facts on malformed sources and pending imports", async () => {
  const goal = "Personal/Goals/2026/Read.md", book = "Personal/Library/Book.md";
  await store.updateText(goal, () => "---\nmetric: {source: library, target: 12}\n---\n");
  await store.updateText(book, () => "---\nstatus: done\nfinished: 2026-09-02\n---\n");
  await confirmLibraryProgress(store, (await previewLibraryProgress(store, goal)).token);
  const before = await readLibraryProgress(store);
  await store.updateText("Personal/Library/Broken.md", () => "---\nstatus: [\n---\n");
  await expect(reconcileLibraryProgress(store)).rejects.toThrow();
  const after = await readLibraryProgress(store);
  expect(after.records).toEqual(before.records);
  expect(after.binding?.lastSuccessAt).toBe(before.binding?.lastSuccessAt);
  expect(after.error).toBeTruthy();
  await store.deleteFile("Personal/Library/Broken.md");
  await store.updateFrontmatter(book, fm => { fm.wereadPending = true; fm.status = "reading"; });
  expect((await previewLibraryProgress(store, goal)).retirements).toEqual([]);
});
it("rejects stale previews and copied identities", async () => {
  const goal = "Personal/Goals/2026/Read.md", book = "Personal/Library/Book.md";
  await store.updateText(goal, () => "---\nmetric: {source: library, target: 12}\n---\n");
  await store.updateText(book, () => "---\nstatus: done\n---\n");
  const preview = await previewLibraryProgress(store, goal);
  expect(preview.after).toBe(0);
  await store.updateFrontmatter(book, fm => { fm.finished = "2026-09-01"; });
  await expect(confirmLibraryProgress(store, preview.token)).rejects.toThrow(/changed/);
  await confirmLibraryProgress(store, (await previewLibraryProgress(store, goal)).token);
  const copied = await store.readFile(book);
  await store.updateText("Personal/Library/Copy.md", () => copied);
  await expect(readLibrarySnapshot(store, "2026-09-17")).rejects.toThrow(/identity/);
});
it("ignores syncthing conflict copies instead of reporting duplicate identities", async () => {
  const book = "Personal/Library/Book.md";
  await store.updateText(book, () => "---\nstatus: done\nfinished: 2026-09-03\nwereadBookId: \"123\"\n---\n");
  const raw = await store.readFile(book);
  await store.updateText("Personal/Library/Book.sync-conflict-20260918-212234-XMUAX5Z.md", () => raw);
  const snapshot = await readLibrarySnapshot(store, "2026-09-17");
  expect(snapshot.facts).toEqual([expect.objectContaining({ title: "Book" })]);
  expect(snapshot.files.map(f => f.rel)).toEqual([book]);
});
it("recovers an interrupted binding but never resurrects a deleted goal", async () => {
  const goal = "Personal/Goals/2026/Read.md", book = "Personal/Library/Book.md";
  await store.updateText(goal, () => "---\nmetric: {source: library, target: 12}\n---\n");
  await store.updateText(book, () => "---\nstatus: done\nfinished: 2026-09-02\n---\n");
  const preview = await previewLibraryProgress(store, goal), write = store.updateText.bind(store);
  vi.spyOn(store, "updateText").mockImplementation(async (rel, fn, opts) => { if (rel === goal) throw new Error("disk failure"); return write(rel, fn, opts); });
  await expect(confirmLibraryProgress(store, preview.token)).rejects.toThrow("disk failure");
  await expect(readLibraryProgress(store)).rejects.toThrow(/recovery/);
  vi.restoreAllMocks();
  const original = await store.readFile(goal);
  await store.deleteFile(goal);
  await expect(confirmLibraryProgress(store, preview.token)).rejects.toThrow(/conflict/);
  expect(await store.readTextIfExists(goal)).toBeNull();
  await store.updateText(goal, () => original);
  expect((await confirmLibraryProgress(store, preview.token)).records).toHaveLength(1);
});
it.each([false, true])("settings reopens an interrupted long-name binding without replacing external edits (conflict=%s)", async conflict => {
  const goal = "Personal/Goals/2026/Read.md", book = `Personal/Library/${"\u4e66".repeat(60)}.md`;
  await store.updateText(goal, () => "---\nmetric: {source: library, target: 12}\n---\nKeep body\n");
  await store.updateText(book, () => "---\nstatus: done\nfinished: 2026-09-02\n---\nReview\n");
  const preview = await previewLibraryProgress(store, goal), write = store.updateText.bind(store);
  vi.spyOn(store, "updateText").mockImplementation(async (rel, fn, opts) => {
    if (rel === book) throw Object.assign(new Error("ENAMETOOLONG backup"), { code: "ENAMETOOLONG" });
    return write(rel, fn, opts);
  });
  await expect(confirmLibraryProgress(store, preview.token)).rejects.toThrow("ENAMETOOLONG");
  await expect(readLibraryProgress(store)).rejects.toThrow("Integration publication pending recovery");
  vi.restoreAllMocks();
  await store.updateText("Personal/Library/New.md", () => "---\nstatus: done\nfinished: 2026-09-03\n---\nNot confirmed\n");
  if (conflict) await store.updateText(book, raw => raw + "External edit\n");
  const recovery = await store.readFile("Personal/integration-progress-recovery.json");
  const bookBefore = await store.readFile(book), newBook = await store.readFile("Personal/Library/New.md");
  vi.spyOn(env, "vaultPath").mockReturnValue(root);
  const responses = await Promise.all([GET(), GET()]);
  for (const response of responses) {
    expect(response.status).toBe(conflict ? 409 : 200);
    const body = await response.json();
    if (conflict) expect(body.error).toContain("Integration recovery conflict");
    else {
      expect(body.state.records).toHaveLength(1);
      expect(body.state.completedToken).toBe(preview.token);
      expect(body.state.binding.goalRel).toBe(goal);
    }
  }
  if (conflict) {
    expect(await store.readFile(book)).toBe(bookBefore);
    expect(await store.readFile("Personal/integration-progress-recovery.json")).toBe(recovery);
    expect(await store.readTextIfExists("Personal/library-progress.json")).toBeNull();
  } else {
    for (const change of preview.changes) expect(await store.readFile(change.rel)).toBe(change.after);
    expect(await store.readFile("Personal/integration-progress-recovery.json")).toBe("null");
  }
  expect(await store.readFile("Personal/Library/New.md")).toBe(newBook);
});
it.each(["2026-02-30", "2026-13-01"])("does not invent a real date from %s", async finished => {
  await store.updateText("Personal/Library/Bad.md", () => `---\nstatus: done\nfinished: ${finished}\n---\n`);
  expect((await readLibrarySnapshot(store, "2026-09-17")).skipped[0].reason).toBe("invalid-date");
});
it("keeps identity across rename and requires review for deletion", async () => {
  const goal = "Personal/Goals/2026/Read.md", book = "Personal/Library/Book.md", renamed = "Personal/Library/New & title.md";
  await store.updateText(goal, () => "---\nmetric: {source: library, target: 12}\n---\n");
  await store.updateText(book, () => "---\nstatus: done\nfinished: 2026-09-02\n---\n");
  await confirmLibraryProgress(store, (await previewLibraryProgress(store, goal)).token);
  const id = (await readLibraryProgress(store)).records[0].id, raw = await store.readFile(book);
  await store.updateText(renamed, () => raw); await store.deleteFile(book);
  expect((await reconcileLibraryProgress(store)).records[0]).toMatchObject({ id, title: "New & title", rel: renamed });
  await store.deleteFile(renamed);
  expect((await reconcileLibraryProgress(store)).records[0].effective).toBe(true);
  const preview = await previewLibraryProgress(store, goal);
  expect(preview.retirements).toHaveLength(1);
  await confirmLibraryProgress(store, preview.token);
  expect((await readLibraryProgress(store)).records[0]).toMatchObject({ id, effective: false });
});
