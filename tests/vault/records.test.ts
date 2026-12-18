import { beforeEach, afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { FactDataError, FactInputError, writeDailyFact } from "@/lib/vault/records";
import { mergeBbdc } from "@/lib/bbdc/ledger";
import { serializeFrontmatter } from "@/lib/vault/frontmatter";

let dir: string, store: VaultStore;
const date = "2026-01-10";
it.each(["add", "replace"] as const)("rejects %s of ledger-managed totals without changing sources", async mode => {
  const data = { quantities: { q_words001: 12 } };
  mergeBbdc(data, { account: "a", habit: "h_read0001", quantity: "q_words001" }, { learned: 20, reviewed: 0 } as Parameters<typeof mergeBbdc>[2]);
  await store.updateText(dailyRel(date), () => serializeFrontmatter(data, "keep\n"));
  const before = await store.readFile(dailyRel(date));
  await expect(writeDailyFact(store, { date, operationId: mode, fact: { kind: "quantity", name: "q_words001", mode, value: 3 } })).rejects.toThrow(/source.managed/i);
  expect(await store.readFile(dailyRel(date))).toBe(before);
});
it.each([true, false])("updates manual source without clearing other sources (%s)", async done => {
  await store.updateText(dailyRel(date), () => "---\nhabits: {h_read0001: true}\nhabit_sources: {h_read0001: {manual: false, bbdc: true}}\n---\n");
  if (!done) {
    const before = await store.readFile(dailyRel(date));
    await expect(writeDailyFact(store, { date, fact: { kind: "habit", name: "h_read0001", done } })).rejects.toThrow(/不可手动取消/);
    expect(await store.readFile(dailyRel(date))).toBe(before);
    return;
  }
  await writeDailyFact(store, { date, fact: { kind: "habit", name: "h_read0001", done } });
  const { data } = parseFrontmatter(await store.readFile(dailyRel(date)));
  expect(data.habits).toEqual({ h_read0001: true });
  expect(data.habit_sources).toEqual({ h_read0001: { manual: done, bbdc: true } });
});
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "facts-")); store = new VaultStore(dir);
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [{ id: "h_read0001", name: "read" }] }));
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: "q_words001", name: "words" }] }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));
it("replays increments without reverting a later replacement and links habits atomically", async () => {
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [{ id: "h_read0001", name: "read", quantity: "q_words001" }] }));
  await store.updateText(dailyRel(date), () => "---\nquantities: {q_words001: 10}\nhabit_notes: {h_read0001: keep}\n---\n![[photo.png]]\n");
  const input = { date, operationId: "add-1", fact: { kind: "quantity" as const, name: "q_words001", mode: "add" as const, value: 3 } };
  expect(await writeDailyFact(store, input)).toEqual({ total: 13, replayed: false });
  expect(await writeDailyFact(new VaultStore(dir), input)).toEqual({ total: 13, replayed: true });
  expect((await writeDailyFact(store, { ...input, operationId: "add-2" })).total).toBe(16);
  await writeDailyFact(store, { ...input, operationId: "replace", expectedValue: 16, fact: { ...input.fact, mode: "replace", value: 8 } });
  expect(await writeDailyFact(store, input)).toEqual({ total: 8, replayed: true });
  const { data, body } = parseFrontmatter(await store.readFile(dailyRel(date)));
  expect(data.habits).toEqual({ h_read0001: true });
  expect(data.habit_notes).toEqual({ h_read0001: "keep" });
  expect(body).toBe("![[photo.png]]\n");
  await expect(writeDailyFact(store, { ...input, fact: { ...input.fact, value: 9 } })).rejects.toThrow(/operation/i);
});
it("does not replay an old uncheck over a newer check; rejects opposing stale actions", async () => {
  const fact = { kind: "habit" as const, name: "h_read0001", done: true };
  await writeDailyFact(store, { date, operationId: "yes", fact });
  const no = { date, operationId: "no", expectedValue: true, fact: { ...fact, done: false } };
  await writeDailyFact(store, no);
  await writeDailyFact(store, { date, operationId: "yes2", expectedValue: false, fact });
  expect((await writeDailyFact(store, no)).replayed).toBe(true);
  await expect(writeDailyFact(store, { ...no, operationId: "stale", expectedValue: false })).rejects.toThrow(/changed/i);
  expect(parseFrontmatter(await store.readFile(dailyRel(date))).data.habits).toEqual({ h_read0001: true });
});
it.each(["", "---\nhabits: []\n---\n", "---\nquantities: {q_words001: broken}\n---\n", "---\nhabit_notes: []\n---\n"])("fails closed for damaged daily data %j", async raw => {
  await store.updateText(dailyRel(date), () => raw);
  await expect(writeDailyFact(store, { date, operationId: "bad", fact: { kind: "quantity", name: "q_words001", mode: "add", value: 3 } })).rejects.toThrow();
  expect(await store.readFile(dailyRel(date))).toBe(raw);
});
it("serializes distinct adds across store instances and zero never clears a historical check", async () => {
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [{ id: "h_read0001", name: "words", quantity: "q_words001" }] }));
  await Promise.all(Array.from({ length: 5 }, (_, i) => writeDailyFact(new VaultStore(dir), { date, operationId: `add-${i}`, fact: { kind: "quantity", name: "q_words001", mode: "add", value: 3 } })));
  expect(parseFrontmatter(await store.readFile(dailyRel(date))).data.quantities).toEqual({ q_words001: 15 });
  await writeDailyFact(store, { date, operationId: "zero", fact: { kind: "quantity", name: "q_words001", mode: "replace", value: 0 } });
  expect(parseFrontmatter(await store.readFile(dailyRel(date))).data.habits).toEqual({ h_read0001: true });
});
it("does not create Daily when quantity linking definitions are damaged", async () => {
  await store.updateText("Personal/habits.json", () => "{");
  await expect(writeDailyFact(store, { date, operationId: "bad", fact: { kind: "quantity", name: "words", mode: "add", value: 3 } })).rejects.toThrow();
  expect(await store.readTextIfExists(dailyRel(date))).toBeNull();
});

const trip = { kind: "event" as const, action: "add" as const, id: "ev-1", type: "travel", title: "川西自驾", start: date, end: "2026-01-12", people: ["小张"], note: "带上相机" };
const readEvents = async (d: string) => parseFrontmatter(await store.readFile(dailyRel(d))).data.events;

it("adds an event into frontmatter without touching unknown keys or body", async () => {
  await store.updateText(dailyRel(date), () => "---\nhabits: {read: true}\ncustom: keep\n---\nbody text\n");
  expect(await writeDailyFact(store, { date, operationId: "ev-add", fact: trip })).toEqual({ replayed: false });
  const { data, body } = parseFrontmatter(await store.readFile(dailyRel(date)));
  expect(data.events).toEqual([{ id: "ev-1", type: "travel", title: "川西自驾", start: date, end: "2026-01-12", people: ["小张"], note: "带上相机" }]);
  expect(data.habits).toEqual({ read: true });
  expect(data.custom).toBe("keep");
  expect(body).toBe("body text\n");
});
it("updates an existing event in place by id", async () => {
  await writeDailyFact(store, { date, operationId: "a", fact: trip });
  await writeDailyFact(store, { date, operationId: "b", fact: { ...trip, action: "update", title: "改名", note: "新备注" } });
  expect(await readEvents(date)).toEqual([{ id: "ev-1", type: "travel", title: "改名", start: date, end: "2026-01-12", people: ["小张"], note: "新备注" }]);
});
it("moves an event to the new start daily and removes it from the old one", async () => {
  await writeDailyFact(store, { date, operationId: "a", fact: trip });
  await writeDailyFact(store, { date: "2026-01-11", operationId: "m", fact: { ...trip, action: "update", start: "2026-01-11", fromDate: date } });
  expect(await readEvents(date)).toEqual([]);
  expect(await readEvents("2026-01-11")).toEqual([{ id: "ev-1", type: "travel", title: "川西自驾", start: "2026-01-11", end: "2026-01-12", people: ["小张"], note: "带上相机" }]);
  // 收据只落目标日记
  expect(parseFrontmatter(await store.readFile(dailyRel(date))).data.workasis_operations ?? {}).not.toHaveProperty("m");
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-01-11"))).data.workasis_operations).toHaveProperty("m");
});
it("tolerates a missing source daily when moving", async () => {
  await writeDailyFact(store, { date: "2026-01-11", operationId: "m", fact: { ...trip, action: "update", start: "2026-01-11", fromDate: "2026-01-09" } });
  expect(await readEvents("2026-01-11")).toHaveLength(1);
  expect(await store.readTextIfExists(dailyRel("2026-01-09"))).toBeNull();
});
it("deletes an event by id", async () => {
  await writeDailyFact(store, { date, operationId: "a", fact: trip });
  expect(await writeDailyFact(store, { date, operationId: "d", fact: { kind: "event", action: "delete", id: "ev-1", fromDate: date } })).toEqual({ replayed: false });
  expect(await readEvents(date)).toEqual([]);
});
it("replays an event add without duplicating", async () => {
  const input = { date, operationId: "ev-replay", fact: trip };
  expect(await writeDailyFact(store, input)).toEqual({ replayed: false });
  expect(await writeDailyFact(new VaultStore(dir), input)).toEqual({ replayed: true });
  expect(await readEvents(date)).toHaveLength(1);
});
it("allows future dates for events but still rejects future habit facts", async () => {
  const future = dayjs().add(3, "day").format("YYYY-MM-DD");
  await writeDailyFact(store, { date: future, operationId: "f", fact: { ...trip, start: future, end: undefined } });
  expect(await readEvents(future)).toHaveLength(1);
  await expect(writeDailyFact(store, { date: future, fact: { kind: "habit", name: "read", done: true } })).rejects.toThrow(/future/i);
});
it.each([
  [{ action: "add", id: "", type: "travel", title: "t", start: date }],
  [{ action: "add", id: "x", type: "", title: "t", start: date }],
  [{ action: "add", id: "x", type: "travel", title: " ", start: date }],
  [{ action: "add", id: "x", type: "travel", title: "t", start: "2026-02-30" }],
  [{ action: "add", id: "x", type: "travel", title: "t", start: date, end: "not-a-date" }],
  [{ action: "add", id: "x", type: "travel", title: "t", start: date, people: ["a", 3] }],
  [{ action: "add", id: "x", type: "travel", title: "t", start: date, people: "a" }],
  [{ action: "add", id: "x", type: "travel", title: "t", start: "2026-01-11" }],
  [{ action: "update", id: "x", type: "travel", title: "t", start: date, fromDate: "2026-13-01" }],
  [{ action: "delete", id: "x" }],
  [{ action: "delete", id: "x", fromDate: "junk" }],
])("rejects invalid event input %#", async fact => {
  await expect(writeDailyFact(store, { date, fact: { kind: "event", ...fact } as never })).rejects.toThrow(FactInputError);
  expect(await store.readTextIfExists(dailyRel(date))).toBeNull();
});
it.each(["---\nevents: {oops: true}\n---\n", "---\nevents:\n  - just-a-string\n---\n", "---\nevents:\n  - {title: 无id}\n---\n"])("fails closed for damaged events data %j", async raw => {
  await store.updateText(dailyRel(date), () => raw);
  await expect(writeDailyFact(store, { date, operationId: "bad", fact: trip })).rejects.toThrow(FactDataError);
  expect(await store.readFile(dailyRel(date))).toBe(raw);
});
