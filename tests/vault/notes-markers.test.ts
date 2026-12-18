import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DailyNotes, dailyRel, NotesConflictError } from "@/lib/vault/daily";
import { VaultStore, BlockMissingError } from "@/lib/vault/store";

let root: string;
let store: VaultStore;
let daily: DailyNotes;
const date = "2026-09-14";
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "notes-markers-"));
  store = new VaultStore(root);
  daily = new DailyNotes(store);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("reads, replaces and appends after title edits without touching surrounding prose or plans", async () => {
  const prefix = '---\ncustom: "keep"\n---\n\n<!-- workasis:media:start -->\nPlan\n<!-- workasis:media:end -->\n\n## My renamed journal\nOutside before\n<!-- workasis:notes:start -->\n';
  const suffix = '<!-- workasis:notes:end -->\nOutside after\n\n## 生活小记\nNot the app notes\n';
  await store.updateText(dailyRel(date), () => prefix + "Original\n" + suffix);
  expect((await daily.readDay(date)).notes).toBe("Original");
  await daily.replaceNotes(date, "### New notes\nEdited", "Original");
  await daily.appendNote(date, "Later");
  expect((await daily.readDay(date)).notes).toBe("### New notes\nEdited\nLater");
  expect(await store.readFile(dailyRel(date))).toBe(prefix + "### New notes\nEdited\nLater\n" + suffix);
  await expect(daily.replaceNotes(date, "Stale", "Original")).rejects.toBeInstanceOf(NotesConflictError);
});

it("creates notes on a missing day", async () => {
  await daily.replaceNotes(date, "First", "");
  expect((await daily.readDay(date)).notes).toBe("First");
});

it.each(["", "## 生活小记\nHandwritten", "<!-- workasis:notes:start -->\nUnclosed"])("rejects replacement without a complete marker pair: %j", async (raw) => {
  await store.updateText(dailyRel(date), () => raw);
  expect((await daily.readDay(date)).notes).toBe("");
  await expect(daily.replaceNotes(date, "New", "")).rejects.toBeInstanceOf(BlockMissingError);
  expect(await store.readFile(dailyRel(date))).toBe(raw);
});
