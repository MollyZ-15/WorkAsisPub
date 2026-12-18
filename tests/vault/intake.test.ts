import { beforeEach, afterEach, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { factErrorResponse, IndexRefreshError } from "@/lib/vault/records";
import { applyFact, retractFact } from "@/lib/vault/intake";
import { openDb } from "@/lib/stats/db";
import { deleteHabitDef } from "@/lib/habits/definitions";

let dir: string, dataDir: string, store: VaultStore, index: string;
const date = "2026-01-10";

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "intake-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "intake-data-"));
  store = new VaultStore(dir);
  index = path.join(dataDir, "index.db");
  await mkdir(path.join(dir, "Personal"), { recursive: true });
  await writeFile(
    path.join(dir, "Personal/habits.json"),
    JSON.stringify({ habits: [
      { id: "h_read0001", name: "read", freq: "daily" },
      { id: "h_words001", name: "背单词", freq: "daily", quantity: "q_words001" },
    ] })
  );
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [
    { id: "q_words001", name: "雅思单词" }, { id: "q_words002", name: "words" }, { id: "q_pages001", name: "pages" },
  ] }));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

const fm = async (d = date) => parseFrontmatter(await store.readFile(dailyRel(d))).data;

it.each([true, false])("serializes deletion and facts across stores (delete first: %s)", async deleteFirst => {
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const blocker = store.updateTextAsync("queue-gate", async () => { entered(); await gate; return "open"; });
  await started;
  const write = () => applyFact(new VaultStore(dir), index, { kind: "habit", id: "h_read0001", date, done: true });
  const remove = () => deleteHabitDef(new VaultStore(dir), "h_read0001");
  const first = deleteFirst ? remove() : write();
  const second = deleteFirst ? write() : remove();
  const results = Promise.allSettled([first, second]);
  release();
  await blocker;
  const settled = await results;
  expect(settled[0].status).toBe("fulfilled");
  expect(settled[1].status).toBe(deleteFirst ? "rejected" : "fulfilled");
  if (deleteFirst) expect(await store.readTextIfExists(dailyRel(date))).toBeNull();
  else expect((await fm()).habits).toEqual({ h_read0001: true });
});

it.each([{}, { habit_notes: { h_read0001: "note" } }, { habits: { h_words001: true } }, { workasis_operations: { unrelated: { payloadHash: "other" } } }])("unrelated daily data does not authorize deleted correction: %j", async data => {
  await store.updateFrontmatter(dailyRel(date), current => Object.assign(current, data));
  await deleteHabitDef(store, "h_read0001");
  const before = await store.readFile(dailyRel(date));
  for (const fact of [{ done: true }, { done: false }, { noteOnly: true, note: "new" }]) {
    await expect(applyFact(store, index, { kind: "habit", id: "h_read0001", date, ...fact })).rejects.toThrow(/deleted/i);
    expect(await store.readFile(dailyRel(date))).toBe(before);
  }
});

it("source-only records authorize notes without creating a manual completion", async () => {
  await store.updateFrontmatter(dailyRel(date), data => { data.habit_sources = { h_read0001: { health: false, manual: false } }; });
  await deleteHabitDef(store, "h_read0001");
  await applyFact(store, index, { kind: "habit", id: "h_read0001", date, noteOnly: true, note: "existing" });
  expect((await fm()).habit_sources).toEqual({ h_read0001: { health: false, manual: false } });
  expect(habitRow(date, "h_read0001")).toMatchObject({ done: 0, note: "existing" });
});

it("source-only completion uses its actual expected state for note corrections", async () => {
  await store.updateFrontmatter(dailyRel(date), data => { data.habit_sources = { h_read0001: { health: true, manual: false } }; });
  await deleteHabitDef(store, "h_read0001");
  await expect(applyFact(store, index, { kind: "habit", id: "h_read0001", date, noteOnly: true, note: "existing", expected: true })).resolves.toMatchObject({ replayed: false });
});

it("independent supplements report only habits they could check", async () => {
  await deleteHabitDef(store, "h_words001");
  const result = await applyFact(store, index, { kind: "quantity", id: "q_words001", date, mode: "supplement", value: 2 });
  expect(result.checkedHabits).toEqual([]);
  expect((await fm()).habits).toEqual({});
});

it("historical quantity context cannot bypass an archived deleted source lock", async () => {
  await store.updateFrontmatter(dailyRel(date), data => {
    data.habits = { h_words001: false };
    data.habit_sources = { h_words001: { health: false } };
    data.quantities = { q_words001: 0 };
  });
  await store.updateText("Personal/habits.json", raw => {
    const doc = JSON.parse(raw); doc.habits[1].archived = true; return JSON.stringify(doc);
  });
  await deleteHabitDef(store, "h_words001");
  await expect(applyFact(store, index, { kind: "quantity", id: "q_words001", date, mode: "replace", value: 2, operationId: "locked", historicalHabitId: "h_words001" })).rejects.toThrow(/source.managed/i);
});

it.each([false, true])("shared totals retain another archived habit's source lock (deleted: %s)", async deleted => {
  await store.updateText("Personal/habits.json", raw => {
    const doc = JSON.parse(raw);
    doc.habits[0].quantity = "q_words001";
    doc.habits[1].archived = true;
    return JSON.stringify(doc);
  });
  if (deleted) await deleteHabitDef(store, "h_words001");
  await store.updateFrontmatter(dailyRel(date), data => {
    data.habits = { h_read0001: false, h_words001: false };
    data.habit_sources = { h_words001: { health: false } };
    data.quantities = { q_words001: 0 };
  });
  const before = await store.readFile(dailyRel(date));
  for (const historicalHabitId of ["h_read0001", undefined]) {
    for (const mode of ["replace", "add"] as const) {
      if (historicalHabitId && mode === "add") continue;
      await expect(applyFact(store, index, {
        kind: "quantity", id: "q_words001", date, mode, value: 2,
        operationId: `${mode}-${historicalHabitId ?? "independent"}`, historicalHabitId,
      })).rejects.toThrow(/source.managed/i);
      expect(await store.readFile(dailyRel(date))).toBe(before);
    }
  }
});

it("deleted BBDC accepts existing source correction but cannot create a quantity on a manual-only date", async () => {
  const input = { kind: "quantity" as const, source: "bbdc" as const, id: "q_words001", habit: "h_words001", account: "acc", rows: [{ date, learned: 5, reviewed: 1 }] };
  await applyFact(store, index, input);
  await applyFact(store, index, { kind: "habit", id: "h_words001", date: "2026-01-09", done: false });
  await deleteHabitDef(store, "h_words001");
  await applyFact(store, index, { ...input, rows: [{ date, learned: 0, reviewed: 0 }] });
  expect((await fm()).quantities).toEqual({ q_words001: 0 });
  await expect(applyFact(store, index, { ...input, rows: [{ date: "2026-01-09", learned: 2, reviewed: 0 }] })).rejects.toThrow(/historical/i);
  await expect(applyFact(store, index, { ...input, rows: [{ date: "2026-01-08", learned: 2, reviewed: 0 }] })).rejects.toThrow(/deleted/i);
  expect(await store.readTextIfExists(dailyRel("2026-01-08"))).toBeNull();
});

it("deleted habits reject absent dates without a Daily but permit false-record correction", async () => {
  await applyFact(store, index, { kind: "habit", id: "h_read0001", date, done: false });
  await deleteHabitDef(store, "h_read0001");
  await expect(applyFact(store, index, { kind: "habit", id: "h_read0001", date: "2026-01-09", done: true })).rejects.toThrow(/deleted/i);
  expect(await store.readTextIfExists(dailyRel("2026-01-09"))).toBeNull();
  await applyFact(store, index, { kind: "habit", id: "h_read0001", date, done: true });
  await retractFact(store, index, { kind: "habit", id: "h_read0001", date });
  expect((await fm()).habits).toEqual({ h_read0001: false });
});

it("note-only corrections preserve source bits and allow clearing", async () => {
  await applyFact(store, index, { kind: "habit", id: "h_read0001", date, done: true, source: "health" });
  await deleteHabitDef(store, "h_read0001");
  const before = await fm();
  for (const note of ["corrected", ""]) {
    await applyFact(store, index, { kind: "habit", id: "h_read0001", date, noteOnly: true, note });
    expect(await fm()).toMatchObject({ habits: before.habits, habit_sources: before.habit_sources, habit_notes: { h_read0001: note } });
  }
  await expect(retractFact(store, index, { kind: "habit", id: "h_read0001", date })).rejects.toThrow(/不可手动取消/);
});

it("historical quantity replacement validates own zero records and relation without disabling independent quantities", async () => {
  await applyFact(store, index, { kind: "habit", id: "h_words001", date, done: false });
  await applyFact(store, index, { kind: "quantity", id: "q_words001", date, mode: "replace", value: 0, operationId: "zero" });
  await deleteHabitDef(store, "h_words001");
  const input = { kind: "quantity" as const, id: "q_words001", date, mode: "replace" as const, value: 4, operationId: "correct", historicalHabitId: "h_words001" };
  await expect(applyFact(store, index, input)).resolves.toMatchObject({ total: 4 });
  await expect(applyFact(store, index, { ...input, id: "q_pages001", operationId: "wrong" })).rejects.toThrow(/historical/i);
  await expect(applyFact(store, index, { ...input, date: "2026-01-09", operationId: "missing" })).rejects.toThrow(/historical/i);
  expect(await store.readTextIfExists(dailyRel("2026-01-09"))).toBeNull();
  await expect(applyFact(store, index, { ...input, mode: "add", operationId: "add" })).rejects.toThrow(/replace/i);
  await applyFact(store, index, { kind: "quantity", id: "q_words001", date: "2026-01-09", mode: "add", value: 3, operationId: "independent" });
  expect((await fm("2026-01-09")).habits).toEqual({});
});

it("bbdc honors per-day receipts and expected totals without overwriting later corrections", async () => {
  const input = { kind: "quantity" as const, source: "bbdc" as const, id: "q_words002", account: "acc", habit: "h_read0001",
    rows: [{ date, learned: 10, reviewed: 2 }], operationId: "remote-1", expected: 0 };
  await applyFact(store, index, input);
  await applyFact(store, index, { ...input, operationId: "remote-2", expected: 10, rows: [{ date, learned: 4, reviewed: 0 }] });
  expect(await applyFact(store, index, input)).toMatchObject({ replayed: true });
  expect((await fm()).quantities).toEqual({ q_words002: 4 });
  await expect(applyFact(store, index, { ...input, rows: [{ date, learned: 20, reviewed: 0 }] })).rejects.toThrow(/payload conflict/i);
  await expect(applyFact(store, index, { ...input, operationId: "stale" })).rejects.toThrow(/changed/i);
});

it("bbdc rejects damaged daily facts without changing the document", async () => {
  await store.createIfMissing(dailyRel(date), "---\nhabits: []\n---\nKeep this body\n");
  const before = await store.readFile(dailyRel(date));
  await expect(applyFact(store, index, { kind: "quantity", source: "bbdc", id: "q_words002", account: "acc", habit: "h_read0001",
    rows: [{ date, learned: 10, reviewed: 2 }] })).rejects.toThrow(/Invalid habits/);
  expect(await store.readFile(dailyRel(date))).toBe(before);
});

it("source facts honor receipts and expected snapshots", async () => {
  const input = { kind: "habit" as const, id: "h_read0001", date, done: true, source: "health", operationId: "health-1", expected: false };
  await applyFact(store, index, input);
  expect(await applyFact(store, index, input)).toEqual({ replayed: true });
  await expect(applyFact(store, index, { ...input, operationId: "health-2", done: false })).rejects.toThrow(/changed/i);
});

it("quantity retraction clears an unmanaged total with a replayable receipt", async () => {
  await applyFact(store, index, { kind: "quantity", date, id: "q_pages001", mode: "add", value: 3, operationId: "add-pages" });
  const input = { kind: "quantity" as const, date, id: "q_pages001", operationId: "clear-pages", expected: 3 };
  await retractFact(store, index, input);
  expect((await fm()).quantities).toEqual({ q_pages001: 0 });
  expect(await retractFact(store, index, input)).toMatchObject({ replayed: true });
});

it("supplement retries do not double count and check expected totals", async () => {
  const input = { kind: "quantity" as const, id: "q_pages001", date, mode: "supplement" as const, value: 3, operationId: "pages-1", expected: 0 };
  await applyFact(store, index, input);
  expect(await applyFact(store, index, input)).toMatchObject({ total: 3, replayed: true });
  await expect(applyFact(store, index, { ...input, operationId: "pages-2" })).rejects.toThrow(/changed/i);
});
const habitRow = (d: string, habit: string) => {
  const db = openDb(index);
  try { return db.prepare("SELECT * FROM habit_checks WHERE date=? AND habit=?").get(d, habit); }
  finally { db.close(); }
};

it("habit apply/retract 走收据幂等并即时刷新索引", async () => {
  const input = { kind: "habit" as const, id: "h_read0001", date, done: true, operationId: "op" };
  expect(await applyFact(store, index, input)).toEqual({ replayed: false });
  expect((await fm()).habits).toEqual({ h_read0001: true });
  expect(habitRow(date, "h_read0001")).toMatchObject({ done: 1 });
  expect(await applyFact(new VaultStore(dir), index, input)).toEqual({ replayed: true });

  await retractFact(store, index, { kind: "habit", id: "h_read0001", date });
  expect((await fm()).habits).toEqual({ h_read0001: false });
  expect(habitRow(date, "h_read0001")).toMatchObject({ done: 0 });
});

it("来源托管打卡（health）建立来源锁，retract 被拒且字节不变", async () => {
  await applyFact(store, index, { kind: "habit", id: "h_read0001", date, done: true, note: "跑步", source: "health" });
  const { habit_sources, habit_notes } = await fm();
  expect(habit_sources).toEqual({ h_read0001: { manual: false, health: true } });
  expect(habit_notes).toEqual({ h_read0001: "跑步" });

  const before = await store.readFile(dailyRel(date));
  await expect(retractFact(store, index, { kind: "habit", id: "h_read0001", date })).rejects.toThrow(/不可手动取消/);
  expect(await store.readFile(dailyRel(date))).toBe(before);
});

it("expected 冲突在 intake 层面生效", async () => {
  await applyFact(store, index, { kind: "habit", id: "h_read0001", date, done: true });
  await expect(retractFact(store, index, { kind: "habit", id: "h_read0001", date, expected: false }))
    .rejects.toThrow(/changed/i);
});

it("quantity supplement 走账本并给绑定习惯按 quantity 来源联动", async () => {
  const result = await applyFact(store, index, { kind: "quantity", id: "q_words001", date, mode: "supplement", value: 80 });
  expect(result).toEqual({ total: 80, replayed: false, checkedHabits: ["h_words001"] });
  const data = await fm();
  expect(data.quantities).toEqual({ q_words001: 80 });
  expect(data.quantity_manual).toEqual({ q_words001: [{ value: 80, mode: "supplement" }] });
  expect(data.habits).toEqual({ h_words001: true });
  expect(data.habit_sources).toEqual({ h_words001: { manual: false, "quantity:q_words001": true } });

  const db = openDb(index);
  try { expect(db.prepare("SELECT value FROM quantities WHERE date=? AND name=?").get(date, "q_words001")).toEqual({ value: 80 }); }
  finally { db.close(); }
});

it("手工总量（add/replace）在已有账本时被拒", async () => {
  await applyFact(store, index, { kind: "quantity", id: "q_words001", date, mode: "supplement", value: 80 });
  await expect(applyFact(store, index, { kind: "quantity", id: "q_words001", date, mode: "add", value: 3, operationId: "m" }))
    .rejects.toThrow(/source.managed/i);
});

it("bbdc 批次写入远端权威账本与来源打卡，整批一次索引刷新", async () => {
  await applyFact(store, index, {
    kind: "quantity", source: "bbdc", id: "q_words001", account: "acc", habit: "h_words001",
    rows: [{ date, learned: 10, reviewed: 5 }],
  });
  const data = await fm();
  expect(data.bbdc).toEqual({ acc: { date, learned: 10, reviewed: 5, habit: "h_words001", quantity: "q_words001" } });
  expect(data.quantity_bbdc).toEqual({ q_words001: 10 });
  expect(data.quantities).toEqual({ q_words001: 10 });
  expect(data.habits).toEqual({ h_words001: true });
  expect(data.habit_sources).toEqual({ h_words001: { manual: false, bbdc: true } });
  expect(habitRow(date, "h_words001")).toMatchObject({ done: 1 });
});

it("event apply + retract", async () => {
  const event = { kind: "event" as const, action: "add" as const, id: "trip", type: "travel", title: "Trip", start: date, date };
  await applyFact(store, index, event);
  expect((await fm()).events).toEqual([{ id: "trip", type: "travel", title: "Trip", start: date }]);
  await retractFact(store, index, { kind: "event", id: "trip", fromDate: date });
  const data = await fm();
  expect(data.events ?? []).toEqual([]);
});

it("写入成功但索引刷新失败时抛 IndexRefreshError，factErrorResponse 给 503", async () => {
  // 索引路径的父级是一个文件 → better-sqlite3 打开失败
  const blocker = path.join(dataDir, "blocker");
  await writeFile(blocker, "not a dir");
  const badIndex = path.join(blocker, "index.db");
  const error = await applyFact(store, badIndex, { kind: "habit", id: "h_read0001", date, done: true, operationId: "op" }).catch(e => e);
  expect(error).toBeInstanceOf(IndexRefreshError);
  expect((await fm()).habits).toEqual({ h_read0001: true }); // 写入已落盘
  const response = factErrorResponse(error);
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ saved: true, refreshFailed: true, replayed: false });
});
