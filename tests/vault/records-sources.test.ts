import { beforeEach, afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter, serializeFrontmatter } from "@/lib/vault/frontmatter";
import { FactDataError, writeDailyFact } from "@/lib/vault/records";

let dir: string, store: VaultStore;
const date = "2026-01-10";
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "fact-sources-")); store = new VaultStore(dir);
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
    { id: "h_read0001", name: "read" }, { id: "h_sport001", name: "运动" },
  ] }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

it.each([
  { done: true, bbdc: false, want: true },
  { done: false, bbdc: false, want: false },
  { done: true, bbdc: true, want: true },
])("writes only the manual source: %j", async ({ done, bbdc, want }) => {
  await store.updateText(dailyRel(date), () => serializeFrontmatter({
    habits: { h_read0001: true }, habit_sources: { h_read0001: { manual: true, bbdc, "quantity:q_words001": false }, h_other001: { custom: true } },
    habit_notes: { h_read0001: "keep" }, custom: "untouched",
  }, "![[photo.png]]\n"));
  expect(await writeDailyFact(store, { date, fact: { kind: "habit", name: "h_read0001", done } })).toEqual({ replayed: false });
  const { data, body } = parseFrontmatter(await store.readFile(dailyRel(date)));
  expect(data.habits).toEqual({ h_read0001: want });
  expect(data.habit_sources).toEqual({ h_read0001: { manual: done, bbdc, "quantity:q_words001": false }, h_other001: { custom: true } });
  expect(data.habit_notes).toEqual({ h_read0001: "keep" });
  expect(data.custom).toBe("untouched");
  expect(body).toBe("![[photo.png]]\n");
});

it("derives a managed habit even when the habits map was absent", async () => {
  await store.updateText(dailyRel(date), () => "---\nhabit_sources: {h_read0001: {bbdc: true}}\n---\nkeep\n");
  await writeDailyFact(store, { date, fact: { kind: "habit", name: "h_read0001", done: true } });
  expect(parseFrontmatter(await store.readFile(dailyRel(date))).data.habits).toEqual({ h_read0001: true });
});

it("preserves event and quantity data across managed checks and event writes", async () => {
  const event = { id: "e_trip0001", type: "travel", title: "Trip", start: date };
  await store.updateText(dailyRel(date), () => serializeFrontmatter({
    habits: { h_read0001: true }, habit_sources: { h_read0001: { manual: true, "quantity:q_words001": true } },
    quantities: { q_words001: 20 }, quantity_manual: { q_words001: [{ value: 20, mode: "supplement" }] },
    habit_notes: { h_read0001: "keep" }, events: [event],
  }, "body\n"));
  const input = { date, operationId: "check", fact: { kind: "habit" as const, name: "h_read0001", done: true } };
  await writeDailyFact(store, input);
  expect(parseFrontmatter(await store.readFile(dailyRel(date))).data.events).toEqual([event]);
  await writeDailyFact(store, { date, operationId: "event", fact: { kind: "event", action: "update", ...event, title: "Updated" } });
  const before = await store.readFile(dailyRel(date));
  expect(await writeDailyFact(new VaultStore(dir), input)).toEqual({ replayed: true });
  expect(await store.readFile(dailyRel(date))).toBe(before);
  const { data, body } = parseFrontmatter(before);
  expect(data.habits).toEqual({ h_read0001: true });
  expect(data.habit_sources).toEqual({ h_read0001: { manual: true, "quantity:q_words001": true } });
  expect(data.quantities).toEqual({ q_words001: 20 });
  expect(data.quantity_manual).toEqual({ q_words001: [{ value: 20, mode: "supplement" }] });
  expect(data.habit_notes).toEqual({ h_read0001: "keep" });
  expect(data.events).toEqual([{ ...event, title: "Updated" }]);
  expect(Object.keys(data.workasis_operations as object)).toEqual(["check", "event"]);
  expect(body).toBe("body\n");
});

it.each(["bbdc", "health", "quantity:q_words001", "custom"])("rejects %s completion unchecks without changing any bytes", async source => {
  for (const manual of [false, true]) {
    const raw = serializeFrontmatter({ habits: { h_read0001: true }, habit_sources: { h_read0001: { manual, [source]: true } }, habit_notes: { h_read0001: "keep" }, quantities: { q_words001: 5 } }, "body\n");
    await store.updateText(dailyRel(date), () => raw);
    await expect(writeDailyFact(store, { date, operationId: "locked", fact: { kind: "habit", name: "h_read0001", done: false, note: "erase" } })).rejects.toThrow(/不可手动取消/);
    expect(await store.readFile(dailyRel(date))).toBe(raw);
  }
});

it("does not infer historical ownership from a name or note", async () => {
  for (const sources of [undefined, { manual: true }, { manual: true, health: false, custom: false }]) {
    await store.updateText(dailyRel(date), () => serializeFrontmatter({ habits: { h_sport001: true }, habit_notes: { h_sport001: "Health 跑步 32 分钟" }, ...(sources ? { habit_sources: { h_sport001: sources } } : {}) }, ""));
    await writeDailyFact(store, { date, fact: { kind: "habit", name: "h_sport001", done: false } });
    expect(parseFrontmatter(await store.readFile(dailyRel(date))).data.habits).toEqual({ h_sport001: false });
  }
});

it("replays a previously accepted uncheck even after a source completes", async () => {
  const input = { date, operationId: "old", fact: { kind: "habit" as const, name: "h_read0001", done: false } };
  await writeDailyFact(store, input);
  await store.updateFrontmatter(dailyRel(date), data => { data.habits = { h_read0001: true }; data.habit_sources = { h_read0001: { health: true } }; });
  const before = await store.readFile(dailyRel(date));
  expect(await writeDailyFact(store, input)).toEqual({ replayed: true });
  expect(await store.readFile(dailyRel(date))).toBe(before);
});

it("keeps managed receipts replay-safe and rejects stale notes without writing a receipt", async () => {
  await store.updateText(dailyRel(date), () => "---\nhabits: {h_read0001: false}\nhabit_sources: {h_read0001: {manual: false, bbdc: false}}\n---\nkeep\n");
  const input = { date, operationId: "check", expectedValue: false, fact: { kind: "habit" as const, name: "h_read0001", done: true, note: "new note" } };
  expect(await writeDailyFact(store, input)).toEqual({ replayed: false });
  await writeDailyFact(store, { date, operationId: "uncheck", expectedValue: true, fact: { kind: "habit", name: "h_read0001", done: false } });
  const before = await store.readFile(dailyRel(date));
  expect(await writeDailyFact(new VaultStore(dir), input)).toEqual({ replayed: true });
  await expect(writeDailyFact(store, { ...input, fact: { ...input.fact, note: "conflict" } })).rejects.toThrow(/payload conflict/i);
  await expect(writeDailyFact(store, { ...input, operationId: "stale", expectedValue: true })).rejects.toThrow(/changed/i);
  expect(await store.readFile(dailyRel(date))).toBe(before);
  const { data } = parseFrontmatter(before);
  expect(data.habits).toEqual({ h_read0001: false });
  expect(data.habit_sources).toEqual({ h_read0001: { manual: false, bbdc: false } });
  expect(data.habit_notes).toEqual({ h_read0001: "new note" });
  expect(Object.keys(data.workasis_operations as object)).toEqual(["check", "uncheck"]);
});

it.each([null, true, [], "broken", { manual: "true" }, { bbdc: 1 }, { custom: null }].map(sources => ({ sources })))("fails closed for malformed per-habit source ledger %j", async ({ sources }) => {
  const raw = serializeFrontmatter({ habits: { h_read0001: true }, habit_sources: { h_read0001: sources } }, "keep\n");
  await store.updateText(dailyRel(date), () => raw);
  await expect(writeDailyFact(store, { date, operationId: "bad", fact: { kind: "habit", name: "h_read0001", done: false } })).rejects.toBeInstanceOf(FactDataError);
  expect(await store.readFile(dailyRel(date))).toBe(raw);
});
