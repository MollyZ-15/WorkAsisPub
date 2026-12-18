import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { VaultStore } from "@/lib/vault/store";
import { upsertHabitDef } from "@/lib/habits/definitions";
import { upsertQuantityDef } from "@/lib/quantities/definitions";
import { applyFact } from "@/lib/vault/intake";
import { DailyNotes } from "@/lib/vault/daily";
import { habitHistory, rebuildIndex } from "@/lib/stats/habits";
import { dailyRel } from "@/lib/vault/daily";
import { saveHabitPhoto } from "@/lib/vault/attachments";
import { derivedCards } from "@/lib/achievements/derived";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
it("links only explicit quantity IDs and preserves history across rename", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "identity-")); roots.push(root);
  const store = new VaultStore(root); const db = path.join(root, "index.db");
  const quantity = await upsertQuantityDef(store, { name: "Read" });
  const sameName = await upsertHabitDef(store, { name: "Read" });
  const linked = await upsertHabitDef(store, { name: "Study", quantity: quantity.id });
  await applyFact(store, db, { kind: "quantity", id: quantity.id, date: "2026-09-01", mode: "add", value: 3, operationId: "one" });
  const day = await new DailyNotes(store).readDay("2026-09-01");
  expect(day.habits[linked.id]).toBe(true);
  expect(day.habits[sameName.id]).toBeUndefined();
  await upsertHabitDef(store, { id: linked.id, name: "Learn" }, { mustExist: true });
  await rebuildIndex(store, db);
  expect(habitHistory(db, linked.id)).toMatchObject([{ date: "2026-09-01", done: true }]);
  await expect(applyFact(store, db, { kind: "habit", id: "h_unknown1", date: "2026-09-01", done: true })).rejects.toThrow(/exist/i);
});

it("skips undefined daily identities without rewriting the journal", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "identity-")); roots.push(root);
  const store = new VaultStore(root); const db = path.join(root, "index.db");
  const raw = "---\nhabits:\n  h_unknown1: true\nquantities:\n  q_unknown1: 5\n---\nKeep me\n";
  await store.updateText(dailyRel("2026-09-01"), () => raw);
  await rebuildIndex(store, db);
  expect(habitHistory(db, "h_unknown1")).toEqual([]);
  expect(await store.readFile(dailyRel("2026-09-01"))).toBe(raw);
});

it("uses lossless habit IDs in media filenames and associations", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "identity-")); roots.push(root);
  const store = new VaultStore(root);
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [{ id: "h_ab-cd_12", name: "Read" }] }));
  const rel = await saveHabitPhoto(store, { date: "2026-09-01", habit: "h_ab-cd_12", mime: "image/jpeg", data: new Uint8Array([1]) });
  expect(path.basename(rel)).toMatch(/^h_ab-cd_12-20260901-/);
  expect(await new DailyNotes(store).readMedia("2026-09-01")).toMatchObject([{ habit: "h_ab-cd_12", path: rel }]);
});

it("derives achievements from stable identities after a rename", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "identity-")); roots.push(root);
  const store = new VaultStore(root); const db = path.join(root, "index.db");
  const habit = await upsertHabitDef(store, { name: "Read" });
  for (const date of ["2026-09-01", "2026-09-02", "2026-09-03"]) {
    await applyFact(store, db, { kind: "habit", id: habit.id, date, done: true });
  }
  await upsertHabitDef(store, { id: habit.id, name: "Read books" }, { mustExist: true });
  expect(await derivedCards(store, db, "2026-09-03")).toMatchObject([{ habit: habit.id, habitName: "Read books", value: 3 }]);
});
