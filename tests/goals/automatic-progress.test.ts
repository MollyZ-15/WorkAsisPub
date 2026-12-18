import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { createGoal } from "@/lib/goals/goals";
import { previewQuantitySync, confirmQuantitySync } from "@/lib/quantities/sync";
import { previewLibraryProgress, confirmLibraryProgress } from "@/lib/library/progress";
import { readGoalJournal } from "@/lib/goals/journal";
import { readAutomaticProgress } from "@/lib/goals/automatic-progress";
import { writeGoalJournal } from "@/lib/goals/journal";
import { goalProgress } from "@/lib/goals/progress";
import { readGoal } from "@/lib/goals/goals";
import { GET } from "@/app/api/goals/journal/route";
let root: string, store: VaultStore;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "automatic-progress-")); store = new VaultStore(root); });
afterEach(async () => { vi.useRealTimers(); await rm(root, { recursive: true, force: true }); });
it("scopes global source records to the requested domain", async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-09-17T12:00:00Z"));
  const rel = await createGoal(store, { title: "Words", year: 2026, status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "词" } });
  await confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel: rel }, [{ date: "2026-09-16", value: 12, reviewed: 2 }])).token);
  expect((await readGoalJournal(store, "", {}, "life")).sourceRecords).toHaveLength(1);
  expect((await readGoalJournal(store, "", {}, "work")).sourceRecords).toHaveLength(0);
});

it("projects Library identities once globally with an encoded title link", async () => {
  const goal = "Personal/Goals/2026/Read.md";
  await store.updateText(goal, () => "---\nmetric: {source: library, target: 12}\n---\n");
  await store.updateText("Personal/Library/A & B.md", () => "---\nstatus: done\nfinished: 2026-09-02\n---\n");
  await confirmLibraryProgress(store, (await previewLibraryProgress(store, goal, "2026-09-17")).token, "2026-09-17");
  const rows = (await readGoalJournal(store, goal)).sourceRecords;
  expect(rows).toHaveLength(1);
  expect(rows[0].automatic).toMatchObject({ kind: "library", value: 1, href: "/library/A%20%26%20B" });
  expect((await readGoalJournal(store)).sourceRecords).toHaveLength(1);
  expect((await readGoalJournal(store)).entries).toHaveLength(0);
});

it("projects only effective BBDC facts and updates the same identity without double counting", async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-09-17T12:00:00Z"));
  const rel = await createGoal(store, { title: "Words", year: 2026, status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "词" } });
  const date = "2026-09-16";
  const sync = async (value: number) => confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel: rel }, [{ date, value }])).token);
  await sync(12);
  const before = await readAutomaticProgress(store, rel, {});
  expect(before).toHaveLength(1);
  await sync(19);
  const after = await readAutomaticProgress(store, rel, {});
  expect(after).toHaveLength(1);
  expect(after[0]).toMatchObject({ date: "2026-09-16", editable: false, automatic: { recordId: before[0].automatic!.recordId, kind: "bbdc", value: 19 } });
  expect((await goalProgress(store, "", (await readGoal(store, rel))!, "2026-09-17")).current).toBe(19);
  expect((await readGoalJournal(store, rel)).entries).toEqual([]);
});

it("resolves a renamed WeRead book by stable identity while preserving the effective completion date", async () => {
  const goal = "Personal/Goals/2026/Read.md";
  await store.updateText(goal, () => "---\nmetric: {source: library, target: 12}\n---\n");
  const old = "Personal/Library/Old.md", current = "Personal/Library/New & Book.md";
  await store.updateText(old, () => "---\nstatus: done\nfinished: 2026-09-02\nwereadBookId: remote-123\nauthor: Author\n---\n");
  await confirmLibraryProgress(store, (await previewLibraryProgress(store, goal, "2026-09-17")).token, "2026-09-17");
  const first = (await readAutomaticProgress(store, goal, {}))[0];
  await store.updateText(current, () => "");
  const raw = await store.readFile(old);
  await store.updateText(current, () => raw);
  await store.deleteFile(old);
  const row = (await readAutomaticProgress(store, goal, {}))[0];
  expect(row).toMatchObject({ date: "2026-09-02", automatic: { recordId: first.automatic!.recordId, href: "/library/New%20%26%20Book", label: "微信读书", value: 1 } });
  expect(row.text).toContain("New & Book");
  expect(row.text).toContain("Author");
});

it("paginates only notes and returns every source record across the whole selected/global range", async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-09-17T12:00:00Z"));
  const rel = await createGoal(store, { title: "Words", year: 2026, status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "词" } });
  const rows = Array.from({ length: 7 }, (_, i) => ({ date: `2026-09-${10 + i}`, value: i + 1 }));
  await confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel: rel }, rows)).token);
  for (let i = 0; i < 3; i++) await writeGoalJournal(store, { action: "create", goalRel: rel, date: "2026-09-16", text: `Manual ${i}`, operationId: `note-${i}`, measurements: [] });
  vi.stubEnv("VAULT_PATH", root);
  try {
    for (const goal of [rel, ""]) {
      const url = `http://localhost/api/goals/journal?goal=${encodeURIComponent(goal)}&limit=2&from=2026-09-10&to=2026-09-16`;
      const first = await (await GET(new Request(url))).json();
      expect(first.entries).toHaveLength(2);
      expect(first.sourceRecords).toHaveLength(7);
      expect(first.nextOffset).toBe(2);
      const next = await (await GET(new Request(`${url}&offset=2`))).json();
      expect(next.entries).toHaveLength(1);
      expect(next.sourceRecords).toHaveLength(7);
      expect(next.nextOffset).toBeNull();
    }
  } finally { vi.unstubAllEnvs(); }
});

it("uses confirmed Library dates and excludes retired records without replaying revisions", async () => {
  const goal = "Personal/Goals/2026/Read.md", book = "Personal/Library/Manual.md";
  await store.updateText(goal, () => "---\nmetric: {source: library, target: 12}\n---\n");
  await store.updateText(book, () => "---\nstatus: done\nfinished: 2026-09-02\n---\n");
  const confirm = async () => confirmLibraryProgress(store, (await previewLibraryProgress(store, goal, "2026-09-17")).token, "2026-09-17");
  await confirm();
  const first = (await readAutomaticProgress(store, goal, {}))[0];
  await store.updateText(book, raw => raw.replace("2026-09-02", "2026-09-05"));
  await confirm();
  const rows = await readAutomaticProgress(store, goal, {});
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ date: "2026-09-05", automatic: { recordId: first.automatic!.recordId, label: "图书馆", href: "/library/Manual" } });
  expect(await readAutomaticProgress(store, goal, { to: "2026-09-02" })).toEqual([]);
  await store.updateText(book, raw => raw.replace("status: done", "status: reading"));
  await confirm();
  expect(await readAutomaticProgress(store, goal, {})).toEqual([]);
  expect((await goalProgress(store, "", (await readGoal(store, goal))!, "2026-09-17")).current).toBe(0);
});
