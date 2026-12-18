import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { readGoalJournal, writeGoalJournal } from "@/lib/goals/journal";

let root: string, store: VaultStore;
const a = "Personal/Goals/2026/a.md", b = "Personal/Goals/2026/b.md", c = "Personal/Goals/2026/c.md";
const date = "2026-09-01";
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "journal-corrections-"));
  store = new VaultStore(root);
  for (const rel of [a, b, c]) await store.createIfMissing(rel, `---\ntitle: ${rel}\n---\n`);
  await writeGoalJournal(store, { action: "create", date, goalRel: a, operationId: "original", text: `Shared [[${b.slice(0, -3)}]]`, measurements: [] });
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function correction() {
  const entry = (await readGoalJournal(store, a)).entries[0];
  return { action: "edit", date, targetDate: "2026-09-02", goalRel: a, targetGoalRel: c, blockId: entry.blockId, snapshot: entry.snapshot, text: "Corrected", measurements: [], operationId: "correction" };
}

it("moves the projected date atomically while retaining source identity, unrelated goals and revisions", async () => {
  const input = await correction();
  await writeGoalJournal(store, input);
  expect((await readGoalJournal(store, a)).entries).toEqual([]);
  expect((await readGoalJournal(store, c, { from: date, to: date })).entries).toEqual([]);
  const entry = (await readGoalJournal(new VaultStore(root), c, { from: input.targetDate, to: input.targetDate })).entries[0];
  expect(entry).toMatchObject({ date: input.targetDate, source: dailyRel(date), blockId: input.blockId, text: "Corrected", editable: true });
  expect(entry.targets.sort()).toEqual([b, c].sort());
  expect(entry.revisions).toEqual([input.snapshot]);
  expect((await readGoalJournal(store, b)).entries).toHaveLength(1);
});

it("replays an exact edit once and rejects stale or reused operation bodies", async () => {
  const input = await correction();
  await writeGoalJournal(store, input);
  const saved = await store.readFile(dailyRel(date));
  await writeGoalJournal(new VaultStore(root), input);
  expect(await store.readFile(dailyRel(date))).toBe(saved);
  await expect(writeGoalJournal(store, { ...input, text: "Stale" })).rejects.toThrow();
  await expect(writeGoalJournal(store, { ...input, operationId: "different" })).rejects.toThrow();
  expect(await store.readFile(dailyRel(date))).toBe(saved);
});

it("changes association on the same date and allows removing only the scoped goal", async () => {
  const input = { ...await correction(), targetDate: date, targetGoalRel: "" };
  await writeGoalJournal(store, input);
  const entry = (await readGoalJournal(store, b)).entries[0];
  expect(entry.date).toBe(date);
  expect(entry.targets).toEqual([b]);
});

it("rejects a destination goal used as source authorization and read-only blocks", async () => {
  const input = await correction();
  const before = await store.readFile(dailyRel(date));
  await expect(writeGoalJournal(store, { ...input, goalRel: c })).rejects.toThrow();
  expect(await store.readFile(dailyRel(date))).toBe(before);
  await store.updateText(dailyRel(date), raw => raw.replace("<!-- workasis:notes:start -->", ""));
  const readonly = await store.readFile(dailyRel(date));
  await expect(writeGoalJournal(store, input)).rejects.toThrow();
  expect(await store.readFile(dailyRel(date))).toBe(readonly);
});

it("serializes competing corrections without losing the winning body", async () => {
  const input = await correction();
  const results = await Promise.allSettled([writeGoalJournal(store, input), writeGoalJournal(new VaultStore(root), { ...input, operationId: "competitor", text: "Other" })]);
  expect(results.map(result => result.status)).toEqual(["fulfilled", "rejected"]);
  expect((await readGoalJournal(store, c)).entries[0].text).toBe("Corrected");
});

it("offers editable date and association controls while addressing the original source date", async () => {
  const ui = await readFile("components/goals/GoalJournal.tsx", "utf8");
  expect(ui).toContain('targetDate: date');
  expect(ui).toContain('entry.source.slice(-13, -3)');
  expect(ui).toContain('<select aria-label="关联目标"');
  expect(ui).not.toContain('disabled={busy || !!editing}');
});

it("keeps corrected dates through later edits, then supports restoring the source date", async () => {
  const input = await correction();
  await writeGoalJournal(store, input);
  const first = (await readGoalJournal(store, c)).entries[0];
  await writeGoalJournal(store, { ...input, goalRel: c, targetDate: undefined, snapshot: first.snapshot, operationId: "second", text: "Later" });
  const second = (await readGoalJournal(store, c)).entries[0];
  expect(second.date).toBe(input.targetDate);
  expect(second.revisions).toHaveLength(2);
  expect(second.revisions[1]).toContain(`workasis:date:${input.targetDate}`);
  await writeGoalJournal(store, { ...input, goalRel: c, targetDate: date, snapshot: second.snapshot, operationId: "third" });
  expect((await readGoalJournal(store, c)).entries[0].date).toBe(date);
});

it("rejects retry after external changes even if its receipt remains", async () => {
  const input = await correction();
  await writeGoalJournal(store, input);
  await store.updateText(dailyRel(date), raw => raw.replace("- Corrected", "- External"));
  const before = await store.readFile(dailyRel(date));
  await expect(writeGoalJournal(store, input)).rejects.toThrow();
  expect(await store.readFile(dailyRel(date))).toBe(before);
});

it("rejects invalid destinations without changing source bytes", async () => {
  const input = await correction();
  const before = await store.readFile(dailyRel(date));
  for (const patch of [{ targetDate: "2026-02-30" }, { targetDate: "2999-01-01" }, { targetGoalRel: "Personal/Goals/2026/missing.md" }]) {
    await expect(writeGoalJournal(store, { ...input, ...patch })).rejects.toThrow();
    expect(await store.readFile(dailyRel(date))).toBe(before);
  }
});
