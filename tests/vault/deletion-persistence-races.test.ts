import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { deleteHabitDef, upsertHabitDef } from "@/lib/habits/definitions";
import { readGoal, upsertGoal } from "@/lib/goals/goals";
import { saveHabitPhoto } from "@/lib/vault/attachments";
import { dailyRel, DAILY_SKELETON, DailyNotes } from "@/lib/vault/daily";

vi.mock("node:fs/promises", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, unlink: vi.fn(fs.unlink) };
});

let root: string, store: VaultStore, other: VaultStore;
beforeEach(async () => {
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(unlink).mockImplementation(actual.unlink);
  root = await mkdtemp(join(tmpdir(), "deletion-persistence-"));
  store = new VaultStore(root);
  other = new VaultStore(root);
});
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });

// Hold admission, not the queue itself: the second store can commit deletion first.
function holdNextWrite() {
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const wait = async () => {
    entered.resolve();
    await resume.promise;
  };
  const text = store.updateText.bind(store);
  const asyncText = store.updateTextAsync.bind(store);
  const binary = store.writeBinaryUnique.bind(store);
  vi.spyOn(store, "updateText").mockImplementationOnce(async (...args) => { await wait(); return text(...args); });
  vi.spyOn(store, "updateTextAsync").mockImplementationOnce(async (...args) => { await wait(); return asyncText(...args); });
  vi.spyOn(store, "writeBinaryUnique").mockImplementationOnce(async (...args) => { await wait(); return binary(...args); });
  return { entered: entered.promise, release: () => resume.resolve() };
}

it.each([false, true])("deletion winning queue admission rejects new goal sources (existing goal: %s)", async editing => {
  const habit = await upsertHabitDef(store, { name: "Read" });
  const goal = { year: 2026, title: "Read", status: "active" as const };
  const rel = "Personal/Goals/2026/Read.md";
  if (editing) await upsertGoal(store, goal);
  const before = await store.readTextIfExists(rel);
  const gate = holdNextWrite();
  const saving = upsertGoal(store, { ...goal, sources: [`habit:${habit.id}`] });
  await gate.entered;
  try { await deleteHabitDef(other, habit.id); } finally { gate.release(); }
  await expect(saving).rejects.toThrow(/deleted/i);
  expect(await store.readTextIfExists(rel)).toBe(before);
});

it("uses current goal references rather than a prequeue snapshot", async () => {
  const habit = await upsertHabitDef(store, { name: "Read" });
  const goal = { year: 2026, title: "Read", status: "active" as const, sources: [`habit:${habit.id}`] };
  const rel = await upsertGoal(store, goal);
  const gate = holdNextWrite();
  const saving = upsertGoal(store, { ...goal, reward: "Book" });
  await gate.entered;
  try {
    await other.updateFrontmatter(rel, data => { delete data.sources; });
    await deleteHabitDef(other, habit.id);
  } finally { gate.release(); }
  await expect(saving).rejects.toThrow(/deleted/i);
  expect((await readGoal(store, rel))?.sources).toBeUndefined();
});

it("deletion winning upload admission leaves no binary or new Daily", async () => {
  const habit = await upsertHabitDef(store, { name: "Draw" });
  const gate = holdNextWrite();
  const saving = saveHabitPhoto(store, { habit: habit.id, date: "2026-09-14", mime: "image/png", data: new Uint8Array([1]) });
  await gate.entered;
  try { await deleteHabitDef(other, habit.id); } finally { gate.release(); }
  await expect(saving).rejects.toThrow(/deleted/i);
  expect(await store.listFiles("Personal/Attachments")).toEqual([]);
  expect(await store.readTextIfExists(dailyRel("2026-09-14"))).toBeNull();
});

it("a rejected media update leaves no orphan binary and preserves the Daily", async () => {
  const habit = await upsertHabitDef(store, { name: "Draw" });
  const rel = dailyRel("2026-09-14");
  await store.updateText(rel, () => "Handwritten without managed markers\n");
  await expect(saveHabitPhoto(store, { habit: habit.id, date: "2026-09-14", mime: "image/png", data: new Uint8Array([1]) })).rejects.toThrow(/media/);
  expect(await store.listFiles("Personal/Attachments")).toEqual([]);
  expect(await store.readFile(rel)).toBe("Handwritten without managed markers\n");
});

it("preserves an existing source when deletion wins before an unrelated goal edit", async () => {
  const habit = await upsertHabitDef(store, { name: "Read" });
  const goal = { year: 2026, title: "Read", status: "active" as const, sources: [`habit:${habit.id}`] };
  const rel = await upsertGoal(store, goal);
  const gate = holdNextWrite();
  const saving = upsertGoal(store, { ...goal, reward: "Book" });
  await gate.entered;
  try { await deleteHabitDef(other, habit.id); } finally { gate.release(); }
  await saving;
  expect(await readGoal(store, rel)).toMatchObject({ sources: goal.sources, reward: "Book" });
});

it("an admitted upload completes before queued deletion and backs up existing prose", async () => {
  const habit = await upsertHabitDef(store, { name: "Draw" });
  const rel = dailyRel("2026-09-14");
  await store.updateText(rel, () => DAILY_SKELETON + "Handwritten prose\n");
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const read = store.readTextIfExists.bind(store);
  vi.spyOn(store, "readTextIfExists").mockImplementationOnce(async path => {
    const raw = await read(path);
    entered.resolve();
    await resume.promise;
    return raw;
  });
  const saving = saveHabitPhoto(store, { habit: habit.id, date: "2026-09-14", mime: "image/png", data: new Uint8Array([1]) });
  await entered.promise;
  const deleting = deleteHabitDef(other, habit.id);
  resume.resolve();
  const binary = await saving;
  await deleting;
  expect(await new DailyNotes(store).readMedia("2026-09-14")).toEqual([{ path: binary, habit: habit.id }]);
  expect(await store.readBinary(binary)).toEqual(Buffer.from([1]));
  expect(await store.readFile(rel)).toContain("Handwritten prose\n");
  const backups = await store.listFiles(".workasis-backups");
  expect(backups).toHaveLength(1);
  expect(await store.readFile(backups[0])).toBe(DAILY_SKELETON + "Handwritten prose\n");
});

it("checked media conflict removes the saved binary without overwriting external text", async () => {
  const habit = await upsertHabitDef(store, { name: "Draw" });
  const rel = dailyRel("2026-09-14");
  const read = store.readTextIfExists.bind(store);
  let reads = 0;
  vi.spyOn(store, "readTextIfExists").mockImplementation(async path => {
    if (path === rel && ++reads === 2) await writeFile(join(root, rel), "External edit\n");
    return read(path);
  });
  await expect(saveHabitPhoto(store, { habit: habit.id, date: "2026-09-14", mime: "image/png", data: new Uint8Array([1]) })).rejects.toThrow(/changed/i);
  expect(await store.listFiles("Personal/Attachments")).toEqual([]);
  expect(await store.readFile(rel)).toBe("External edit\n");
});

it("does not remove a referenced binary when cleanup fails after the Daily commits", async () => {
  const habit = await upsertHabitDef(store, { name: "Draw" });
  const rel = dailyRel("2026-09-14");
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(unlink).mockImplementation(async file => {
    if (String(file).startsWith(join(root, rel) + ".tmp-")) throw new Error("Daily cleanup failed");
    return actual.unlink(file);
  });
  await expect(saveHabitPhoto(store, { habit: habit.id, date: "2026-09-14", mime: "image/png", data: new Uint8Array([1]) })).rejects.toThrow("Daily cleanup failed");
  const media = await new DailyNotes(store).readMedia("2026-09-14");
  expect(media).toHaveLength(1);
  expect(await store.readBinary(media[0].path)).toEqual(Buffer.from([1]));
});

it("a failed Daily backup rolls back only the new binary and leaves the queue usable", async () => {
  const habit = await upsertHabitDef(store, { name: "Draw" });
  const input = { habit: habit.id, date: "2026-09-14", mime: "image/png", data: new Uint8Array([1]) };
  const binary = await saveHabitPhoto(store, input);
  const rel = dailyRel(input.date);
  const before = await store.readFile(rel);
  await writeFile(join(root, ".workasis-backups"), "Not a directory");
  await expect(saveHabitPhoto(other, input)).rejects.toThrow();
  expect(await store.listFiles("Personal/Attachments")).toEqual([binary]);
  expect(await store.readBinary(binary)).toEqual(Buffer.from([1]));
  expect(await store.readFile(rel)).toBe(before);
  expect(await store.listDir("Daily/2026/09")).toEqual(["2026-09-14.md"]);
  await deleteHabitDef(other, habit.id);
});

it("a binary write failure does not create a Daily", async () => {
  const habit = await upsertHabitDef(store, { name: "Draw" });
  await writeFile(join(root, "Personal/Attachments"), "Not a directory");
  await expect(saveHabitPhoto(store, { habit: habit.id, date: "2026-09-14", mime: "image/png", data: new Uint8Array([1]) })).rejects.toThrow();
  expect(await store.readTextIfExists(dailyRel("2026-09-14"))).toBeNull();
  expect(await store.readFile("Personal/Attachments")).toBe("Not a directory");
});

it("an admitted goal source write commits before queued deletion", async () => {
  const habit = await upsertHabitDef(store, { name: "Read" });
  const rel = "Personal/Goals/2026/Read.md";
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const read = store.readTextIfExists.bind(store);
  vi.spyOn(store, "readTextIfExists").mockImplementation(async path => {
    const raw = await read(path);
    if (path === rel) { entered.resolve(); await resume.promise; }
    return raw;
  });
  const goal = { year: 2026, title: "Read", status: "active" as const, metric: { source: `habit:${habit.id}`, target: 10 } };
  const saving = upsertGoal(store, goal);
  await entered.promise;
  const deleting = deleteHabitDef(other, habit.id);
  resume.resolve();
  await saving;
  await deleting;
  // The retained daily frequency determines the target; deletion must not lose the admitted source.
  expect(await readGoal(store, rel)).toMatchObject({ metric: { source: goal.metric.source, target: 365 } });
});
