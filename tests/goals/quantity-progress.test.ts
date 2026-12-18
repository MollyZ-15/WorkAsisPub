import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, readGoal } from "@/lib/goals/goals";
import { readQuantityDefs, upsertQuantityDef } from "@/lib/quantities/definitions";
import { readQuantityProgress, writeQuantityProgress } from "@/lib/goals/quantity-progress";
import { readHabitDefs, upsertHabitDef } from "@/lib/habits/definitions";
import { dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter, serializeFrontmatter } from "@/lib/vault/frontmatter";
import { writeDailyFact } from "@/lib/vault/records";
import { goalProgress } from "@/lib/goals/progress";
import { GET, POST } from "@/app/api/goals/quantity-progress/route";
import { POST as createApi } from "@/app/api/goals/route";
import { randomUUID } from "node:crypto";
import { goalDetail } from "@/lib/goals/detail";
import { BbdcService } from "@/lib/bbdc/service";
import { saveGoalSetup } from "@/lib/goals/setup";
import { GET as detailApi } from "@/app/api/goals/[title]/route";
import { previewQuantitySync, confirmQuantitySync, updateQuantitySync, fallbackQuantitySync } from "@/lib/quantities/sync";

let dir: string, store: VaultStore, rel: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "goal-quantity-")); store = new VaultStore(dir);
  rel = await createGoal(store, { title: "Savings", year: dayjs().year(), status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "yuan", allowNegative: false } });
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const add = (value: number, operationId: string, date = dayjs().format("YYYY-MM-DD")) => writeQuantityProgress(store, { goalRel: rel, date, value, mode: "add", operationId });

it.each(["legacy", "manual", "ai"])("allows %s values with only manual source ledgers", async source => {
  const [q] = await readQuantityDefs(store);
  const h = await upsertHabitDef(store, { name: "Save", quantity: q.id });
  const date = dayjs().format("YYYY-MM-DD");
  await store.updateText(dailyRel(date), () => serializeFrontmatter({ quantities: { [q.id]: 36, other: 7 }, quantity_manual: { [q.id]: [{ value: 36, mode: "supplement" }] }, habit_sources: { [h.id]: { manual: true, bbdc: false } }, ...(source !== "legacy" ? { quantity_records: [{ id: "original", quantity: q.id, date, value: 36, note: "AI input", source, kind: "add" }] } : {}) }, "keep"));
  const r = (await readQuantityProgress(store, rel)).records[0];
  expect(r).toMatchObject({ canEditValue: true, canEditNote: true });
  const result = await writeQuantityProgress(store, { goalRel: rel, date, mode: "edit-record", recordId: r.id, expectedSnapshot: r.snapshot, value: 30, note: "corrected", operationId: "edit" });
  expect(result.total).toBe(30);
  expect(result.records[0].source).toBe(source);
  const data = parseFrontmatter(await store.readFile(dailyRel(date))).data;
  expect(data.quantities).toEqual({ [q.id]: 30, other: 7 });
});

it.each(["bbdc", "fire", "unknown", "sync-mode", "legacy-bbdc", "habit-source"])("locks %s values but permits idempotent notes without fact side effects", async source => {
  const [q] = await readQuantityDefs(store);
  const h = await upsertHabitDef(store, { name: "Save", quantity: q.id });
  const date = dayjs().format("YYYY-MM-DD");
  await store.updateText(dailyRel(date), () => serializeFrontmatter({ quantities: { [q.id]: 36, other: 7 }, habits: { [h.id]: false }, habit_notes: { [h.id]: "keep" }, ...(source === "legacy-bbdc" ? { quantity_bbdc: { [q.id]: 36 } } : { quantity_records: [{ id: "original", quantity: q.id, date, value: 36, note: "source note", source: source === "sync-mode" ? "manual" : source, kind: "add" }] }) }, "keep"));
  if (source === "sync-mode") await upsertQuantityDef(store, { ...q, mode: "sync" });
  if (source === "habit-source") await store.updateText(dailyRel(date), raw => {
    const { data, body } = parseFrontmatter(raw);
    (data.quantity_records as Array<{ source: string }>)[0].source = "manual";
    data.habit_sources = { [h.id]: { health: true } };
    return serializeFrontmatter(data, body);
  });
  const r = (await readQuantityProgress(store, rel)).records[0];
  expect(r).toMatchObject({ canEditValue: false, canEditNote: true });
  const input = { goalRel: rel, date, mode: "edit-record" as const, recordId: r.id, expectedSnapshot: r.snapshot, value: 36, note: "my note", operationId: "note" };
  await expect(writeQuantityProgress(store, { ...input, value: 30 })).rejects.toThrow(/managed/i);
  const before = parseFrontmatter(await store.readFile(dailyRel(date)));
  const result = await writeQuantityProgress(store, input);
  expect(result.records[0]).toMatchObject({ value: 36, note: "my note", source: r.source });
  const after = parseFrontmatter(await store.readFile(dailyRel(date)));
  for (const key of ["quantities", "habits", "habit_notes", "habit_sources", "quantity_bbdc", "quantity_manual"]) expect(after.data[key]).toEqual(before.data[key]);
  expect(after.body).toBe(before.body);
  expect(await writeQuantityProgress(store, input)).toMatchObject({ replayed: true });
  await expect(writeQuantityProgress(store, { ...input, operationId: "stale" })).rejects.toThrow(/changed/i);
  await expect(writeQuantityProgress(store, { ...input, note: "different" })).rejects.toThrow(/conflict/i);
});

it("keeps user notes across source projection changes and manual fallback", async () => {
  const date = dayjs().format("YYYY-MM-DD");
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel: rel, start: date, end: date }, [{ date, value: 36 }]);
  await confirmQuantitySync(store, preview.token);
  const r = (await readQuantityProgress(store, rel)).records[0];
  await writeQuantityProgress(store, { goalRel: rel, date, mode: "edit-record", recordId: r.id, expectedSnapshot: r.snapshot, value: 36, note: "personal", operationId: "note" });
  await updateQuantitySync(store, "bbdc", async () => [{ date, value: 40 }]);
  expect((await readQuantityProgress(store, rel)).records[0]).toMatchObject({ id: r.id, value: 40, note: "personal", userNote: "personal", canEditValue: false });
  await fallbackQuantitySync(store, "bbdc");
  expect((await readQuantityProgress(store, rel)).records[0]).toMatchObject({ note: "personal", canEditValue: false, canEditNote: true });
  expect(await add(2, "fallback")).toMatchObject({ total: 42 });
});

it("does not create absent habit maps when annotating a legacy total", async () => {
  const [q] = await readQuantityDefs(store);
  const date = dayjs().format("YYYY-MM-DD");
  await store.updateText(dailyRel(date), () => serializeFrontmatter({ quantities: { [q.id]: 36 } }, "keep"));
  const r = (await readQuantityProgress(store, rel)).records[0];
  await writeQuantityProgress(store, { goalRel: rel, date, mode: "edit-record", recordId: r.id, expectedSnapshot: r.snapshot, value: 36, note: "personal", operationId: "note" });
  const { data } = parseFrontmatter(await store.readFile(dailyRel(date)));
  expect(data.habits).toBeUndefined();
  expect(data.habit_notes).toBeUndefined();
  expect(data.habit_sources).toBeUndefined();
  expect(data.quantity_records).toEqual([expect.objectContaining({ id: r.id, source: "legacy", value: 36 })]);
});

it("edits a legacy residual in place, preserving same-day facts and creation receipts", async () => {
  const [q] = await readQuantityDefs(store);
  const date = dayjs().format("YYYY-MM-DD");
  await store.updateText(dailyRel(date), () => `---\nquantities: {${q.id}: 36}\n---\nkeep\n`);
  const before = await add(2, "new", date);
  const old = before.records.find(r => r.kind === "legacy-day")!;
  expect(old.editable).toBe(true);
  const input = { goalRel: rel, date, recordId: old.id, value: 30, note: "corrected", expectedSnapshot: old.snapshot!, operationId: "edit", mode: "edit-record" as const };
  const result = await writeQuantityProgress(store, input);
  expect(result.total).toBe(32);
  expect(result.records).toEqual(expect.arrayContaining([expect.objectContaining({ id: old.id, value: 30, note: "corrected" }), expect.objectContaining({ id: "new", value: 2 })]));
  expect(result.records.find(r => r.id === old.id)?.createdAt).toBeUndefined();
  expect(await writeQuantityProgress(store, input)).toMatchObject({ total: 32, replayed: true });
  await expect(writeQuantityProgress(store, { ...input, value: 31 })).rejects.toThrow(/conflict/i);
  await expect(writeQuantityProgress(store, { ...input, operationId: "stale" })).rejects.toThrow(/changed/i);
  expect(await add(2, "new", date)).toMatchObject({ total: 32, replayed: true });
});

it("persists a quantity creation timestamp across idempotent replay", async () => {
  const first = await add(1, "timestamp");
  expect(first.records[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  const replay = await add(1, "timestamp");
  expect(replay.records[0].createdAt).toBe(first.records[0].createdAt);
});

it("edits notes and values without reverting completed habits", async () => {
  const [q] = await readQuantityDefs(store);
  const h = await upsertHabitDef(store, { name: "Save", quantity: q.id });
  const first = (await add(2, "original")).records[0];
  const input = { goalRel: rel, date: first.date, recordId: first.id, expectedSnapshot: first.snapshot, value: 0, note: "zero", mode: "edit-record" as const, operationId: "zero" };
  const result = await writeQuantityProgress(store, input);
  expect(result).toMatchObject({ total: 0, records: [{ value: 0, note: "zero", createdAt: first.createdAt }] });
  expect(parseFrontmatter(await store.readFile(dailyRel(first.date))).data.habits).toEqual({ [h.id]: true });
  await expect(writeQuantityProgress(store, { ...input, value: -1, operationId: "negative", expectedSnapshot: result.records[0].snapshot })).rejects.toThrow(/negative/i);
  await upsertQuantityDef(store, { ...q, allowNegative: true });
  expect(await writeQuantityProgress(store, { ...input, value: -1, operationId: "negative", expectedSnapshot: result.records[0].snapshot })).toMatchObject({ total: -1 });
});

it("rejects foreign records, duplicate IDs, inactive facts and source locks", async () => {
  const [q] = await readQuantityDefs(store);
  const first = (await add(2, "original")).records[0];
  const input = { goalRel: rel, date: first.date, recordId: first.id, expectedSnapshot: first.snapshot, value: 1, mode: "edit-record" as const, operationId: "edit" };
  const other = await createGoal(store, { title: "Other", year: dayjs().year(), status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "yuan" } });
  await expect(writeQuantityProgress(store, { ...input, goalRel: other })).rejects.toThrow(/belong/i);
  await upsertQuantityDef(store, { ...q, mode: "sync" });
  await expect(writeQuantityProgress(store, input)).rejects.toThrow(/managed/i);
  await upsertQuantityDef(store, { ...q, mode: "manual" });
  const raw = await store.readFile(dailyRel(first.date));
  for (const patch of [ { source: "fire" }, { effective: false } ]) {
    await store.updateText(dailyRel(first.date), () => {
      const { data, body } = parseFrontmatter(raw);
      Object.assign((data.quantity_records as Record<string, unknown>[])[0], patch);
      return serializeFrontmatter(data, body);
    });
    await expect(writeQuantityProgress(store, input)).rejects.toThrow(/managed|inactive/i);
  }
  await store.updateText(dailyRel(first.date), () => {
    const { data, body } = parseFrontmatter(raw);
    (data.quantity_records as unknown[]).push((data.quantity_records as unknown[])[0]);
    return serializeFrontmatter(data, body);
  });
  await expect(writeQuantityProgress(store, input)).rejects.toThrow(/unique/i);
});

it("edits this month's month-end adjustment as a negative delta without completing habits", async () => {
  const [q] = await readQuantityDefs(store);
  const h = await upsertHabitDef(store, { name: "Save", quantity: q.id });
  const before = await writeQuantityProgress(store, { goalRel: rel, date: dayjs().format("YYYY-MM"), value: 2, expectedTotal: 0, mode: "adjust-month", operationId: "month" });
  const r = before.records[0];
  expect(await writeQuantityProgress(store, { goalRel: rel, date: r.date, value: -3, mode: "edit-record", recordId: r.id, expectedSnapshot: r.snapshot, operationId: "edit-month" })).toMatchObject({ total: -3 });
  expect(parseFrontmatter(await store.readFile(dailyRel(r.date))).data.habits).not.toHaveProperty(h.id);
});

it("rejects reusing an edit receipt for another dated record", async () => {
  const a = (await add(2, "a", `${dayjs().year()}-01-01`)).records[0];
  const b = (await add(3, "b", `${dayjs().year()}-01-02`)).records[0];
  const edit = (r: typeof a) => writeQuantityProgress(store, { goalRel: rel, date: r.date, value: 1, mode: "edit-record", recordId: r.id, expectedSnapshot: r.snapshot, operationId: "shared-edit" });
  await edit(a);
  await expect(edit(b)).rejects.toThrow(/conflict/i);
});

it("returns 409 for a stale API edit and keeps source-managed legacy totals read-only", async () => {
  const r = (await add(2, "original")).records[0];
  process.env.VAULT_PATH = dir; process.env.DATABASE_PATH = path.join(dir, "index.db");
  try {
    const input = { goalRel: rel, date: r.date, value: 1, mode: "edit-record", recordId: r.id, expectedSnapshot: "stale", operationId: "edit" };
    expect((await POST(new Request("http://test/api/goals/quantity-progress", { method: "POST", body: JSON.stringify(input) }))).status).toBe(409);
  } finally { delete process.env.VAULT_PATH; delete process.env.DATABASE_PATH; }
  const [q] = await readQuantityDefs(store);
  await store.updateText(dailyRel(r.date), () => `---\nquantities: {${q.id}: 36}\nquantity_bbdc: {${q.id}: 36}\n---\n`);
  const legacy = (await readQuantityProgress(store, rel)).records[0];
  expect(legacy.editable).toBe(false);
  await expect(writeQuantityProgress(store, { goalRel: rel, date: legacy.date, value: 30, mode: "edit-record", recordId: legacy.id, expectedSnapshot: legacy.snapshot, operationId: "locked" })).rejects.toThrow(/managed/i);
});

it("does not allow a forged future ordinary record through the edit exception", async () => {
  const r = (await add(2, "original")).records[0];
  const future = dayjs().add(1, "day").format("YYYY-MM-DD");
  const raw = await store.readFile(dailyRel(r.date));
  await store.updateText(dailyRel(future), () => {
    const { data, body } = parseFrontmatter(raw);
    data.quantity_records = [{ ...r, id: "future", date: future }];
    data.workasis_operations = {};
    return serializeFrontmatter(data, body);
  });
  await expect(writeQuantityProgress(store, { goalRel: rel, date: future, value: 1, mode: "edit-record", recordId: "future", expectedSnapshot: "any", operationId: "edit-future" })).rejects.toThrow(/future/i);
});

it("creates an owned stable quantity without a pre-existing definition", async () => {
  const [q] = await readQuantityDefs(store);
  expect(q).toMatchObject({ goalRel: rel, unit: "yuan", allowNegative: false });
  expect((await readGoal(store, rel))?.metric?.source).toBe(`quantity:${q.id}`);
  await expect(createGoal(store, { title: "Other", year: dayjs().year(), status: "active", metric: { source: `quantity:${q.id}`, target: 1 } })).rejects.toThrow(/own|bound|belong/i);
});
it("records notes atomically, retries once and completes a linked habit", async () => {
  const [q] = await readQuantityDefs(store);
  const h = await upsertHabitDef(store, { name: "Save", quantity: q.id });
  const input = { goalRel: rel, date: dayjs().format("YYYY-MM-DD"), value: 20, mode: "add" as const, note: "deposit", operationId: "one" };
  await writeQuantityProgress(store, input);
  const result = await writeQuantityProgress(store, input);
  expect(result).toMatchObject({ total: 20, replayed: true, records: [{ id: "one", note: "deposit", value: 20, kind: "add", source: "manual" }] });
  expect(parseFrontmatter(await store.readFile(dailyRel(input.date))).data.habits).toEqual({ [h.id]: true });
  await expect(writeQuantityProgress(store, { ...input, value: 21 })).rejects.toThrow(/conflict/i);
});
it("rejects negative adds by default but permits correction deltas and counts this month immediately", async () => {
  await expect(add(-1, "negative")).rejects.toThrow(/negative/i);
  await add(20, "one");
  const date = dayjs().format("YYYY-MM");
  const input = { goalRel: rel, date, value: 5, expectedTotal: 20, mode: "adjust-month" as const, operationId: "adjust" };
  expect(await writeQuantityProgress(store, input)).toMatchObject({ total: 5 });
  expect(await writeQuantityProgress(store, input)).toMatchObject({ total: 5, replayed: true });
  await add(2, "later");
  expect(await readQuantityProgress(store, rel)).toMatchObject({ total: 7, records: expect.arrayContaining([expect.objectContaining({ value: -15, kind: "adjustment", date: dayjs().endOf("month").format("YYYY-MM-DD") })]) });
  expect(await goalProgress(store, path.join(dir, "index.db"), (await readGoal(store, rel))!, dayjs().format("YYYY-MM-DD"))).toMatchObject({ current: 7 });
  await expect(writeQuantityProgress(store, { ...input, operationId: "stale" })).rejects.toThrow(/changed/i);
});
it("keeps legacy daily totals honest instead of inventing transaction history", async () => {
  const [q] = await readQuantityDefs(store);
  const date = dayjs().startOf("year").format("YYYY-MM-DD");
  await store.updateText(dailyRel(date), () => `---\nquantities: {${q.id}: 12}\n---\nkeep\n`);
  await add(3, "new", date);
  expect(await readQuantityProgress(store, rel)).toMatchObject({ total: 15, records: expect.arrayContaining([expect.objectContaining({ kind: "legacy-day", value: 12 }), expect.objectContaining({ kind: "add", value: 3 })]) });
});
it("locks all manual quantity writes in sync mode, including habit entry paths", async () => {
  const [q] = await readQuantityDefs(store);
  await upsertQuantityDef(store, { ...q, mode: "sync" });
  expect(await readQuantityProgress(store, rel)).toMatchObject({ mode: "sync" });
  await expect(add(1, "no")).rejects.toThrow(/managed/i);
  for (const mode of ["add", "replace", "supplement", "extra"] as const) {
    await expect(writeDailyFact(store, { date: dayjs().format("YYYY-MM-DD"), operationId: mode, fact: { kind: "quantity", name: q.id, mode, value: 1 } })).rejects.toThrow(/managed/i);
  }
});

it("rejects operation reuse on a different date", async () => {
  await add(3, "same", `${dayjs().year()}-01-01`);
  await expect(add(3, "same", `${dayjs().year()}-01-02`)).rejects.toThrow(/conflict/i);
});

it("migrates a legacy single owner idempotently without changing ID or totals", async () => {
  const quantity = await upsertQuantityDef(store, { name: "Legacy", unit: "words" });
  const legacyRel = `Personal/Goals/${dayjs().year()}/Legacy.md`;
  await store.updateText(legacyRel, () => `---\nmetric: {source: 'quantity:${quantity.id}', target: 100}\n---\noriginal\n`);
  await store.updateText(dailyRel(`${dayjs().year()}-01-01`), () => `---\nquantities: {${quantity.id}: 12}\nquantity_bbdc: {${quantity.id}: 12}\n---\n`);
  expect(await readQuantityProgress(store, legacyRel)).toMatchObject({ total: 12, records: [{ kind: "legacy-day", value: 12 }] });
  expect(await readQuantityProgress(store, legacyRel)).toMatchObject({ total: 12 });
  expect((await readQuantityDefs(store)).find(q => q.id === quantity.id)?.goalRel).toBe(legacyRel);
});

it("supports negative daily totals and does not check habits for a month adjustment", async () => {
  const [q] = await readQuantityDefs(store);
  await upsertQuantityDef(store, { ...q, allowNegative: true });
  const h = await upsertHabitDef(store, { name: "Save", quantity: q.id });
  expect(await add(-3, "negative")).toMatchObject({ total: -3 });
  await writeQuantityProgress(store, { goalRel: rel, date: dayjs().format("YYYY-MM"), value: 10, expectedTotal: -3, operationId: "adjust", mode: "adjust-month" });
  const data = parseFrontmatter(await store.readFile(dailyRel(dayjs().endOf("month").format("YYYY-MM-DD")))).data;
  expect(data.habits).not.toHaveProperty(h.id);
});

it("exposes the API contract and creates a quantity through setup replay", async () => {
  process.env.VAULT_PATH = dir; process.env.DATABASE_PATH = path.join(dir, "index.db");
  try {
    const habit = await upsertHabitDef(store, { name: "Save daily" });
    const payload = { title: "API savings", year: dayjs().year(), metric: { source: "quantity:new", target: 100 }, quantity: { unit: "yuan", habitId: habit.id }, setup: { operationId: randomUUID() } };
    const request = () => new Request("http://test/api/goals", { method: "POST", body: JSON.stringify(payload) });
    const first = await createApi(request());
    expect(first.status).toBe(200);
    expect((await createApi(request())).status).toBe(200);
    const goalRel = (await first.json()).rel;
    const quantity = (await readQuantityDefs(store)).find(q => q.goalRel === goalRel)!;
    expect((await readHabitDefs(store)).find(h => h.id === habit.id)?.quantity).toBe(quantity.id);
    const response = await POST(new Request("http://test/api/goals/quantity-progress", { method: "POST", body: JSON.stringify({ goalRel, date: dayjs().format("YYYY-MM-DD"), value: 12, mode: "add", operationId: "api-one" }) }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ total: 12, unit: "yuan", allowNegative: false, mode: "manual", records: [{ id: "api-one", kind: "add", source: "manual" }] });
    expect((await GET(new Request(`http://test/api/goals/quantity-progress?goalRel=${encodeURIComponent(goalRel)}&limit=1`))).status).toBe(200);
  } finally { delete process.env.VAULT_PATH; delete process.env.DATABASE_PATH; }
});

it("shows the immediate month-end adjustment in the detail monthly grid", async () => {
  const index = path.join(dir, "index.db");
  await writeQuantityProgress(store, { goalRel: rel, date: dayjs().format("YYYY-MM"), value: 10, expectedTotal: 0, operationId: "month", mode: "adjust-month" }, index);
  const detail = await goalDetail(store, index, (await readGoal(store, rel))!, dayjs().format("YYYY-MM-DD"));
  expect(detail.monthly).toContainEqual(expect.objectContaining({ month: dayjs().format("YYYY-MM"), count: 10 }));
  process.env.VAULT_PATH = dir; process.env.DATABASE_PATH = index;
  try {
    const response = await detailApi(new Request(`http://test/api/goals/Savings?year=${dayjs().year()}`), { params: Promise.resolve({ title: "Savings" }) });
    expect(response.status).toBe(200);
    expect((await response.json()).monthly).toContainEqual({ month: dayjs().format("YYYY-MM"), count: 10 });
  } finally { delete process.env.VAULT_PATH; delete process.env.DATABASE_PATH; }
});

it("rejects future adds/months and excludes month-end facts outside a custom period", async () => {
  await expect(add(1, "future", dayjs().add(1, "day").format("YYYY-MM-DD"))).rejects.toThrow(/future/i);
  await expect(writeQuantityProgress(store, { goalRel: rel, date: dayjs().add(1, "month").format("YYYY-MM"), value: 10, expectedTotal: 0, operationId: "future-month", mode: "adjust-month" })).rejects.toThrow(/month/i);
  await writeQuantityProgress(store, { goalRel: rel, date: dayjs().format("YYYY-MM"), value: 10, expectedTotal: 0, operationId: "month", mode: "adjust-month" });
  const goal = (await readGoal(store, rel))!;
  expect(await goalProgress(store, path.join(dir, "index.db"), { ...goal, end: dayjs().endOf("month").subtract(1, "day").format("YYYY-MM-DD") }, dayjs().format("YYYY-MM-DD"))).toMatchObject({ current: 0 });
});

it("does not bypass legacy source locks with month adjustments", async () => {
  const [q] = await readQuantityDefs(store);
  const date = `${dayjs().format("YYYY-MM")}-01`;
  await store.updateText(dailyRel(date), () => `---\nquantities: {${q.id}: 12}\nquantity_bbdc: {${q.id}: 12}\n---\n`);
  await expect(writeQuantityProgress(store, { goalRel: rel, date: dayjs().format("YYYY-MM"), value: 20, expectedTotal: 12, mode: "adjust-month", operationId: "locked" })).rejects.toThrow(/managed/i);
});

it("serializes concurrent month adjustments so only one expected total wins", async () => {
  const input = { goalRel: rel, date: dayjs().format("YYYY-MM"), value: 10, expectedTotal: 0, mode: "adjust-month" as const };
  const results = await Promise.allSettled([writeQuantityProgress(store, { ...input, operationId: "a" }), writeQuantityProgress(store, { ...input, operationId: "b" })]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect(await readQuantityProgress(store, rel)).toMatchObject({ total: 10 });
});

it("binds a selected binary habit without changing frequency and reuses its quantity history", async () => {
  const q = await upsertQuantityDef(store, { name: "Words", unit: "words" });
  const h = await upsertHabitDef(store, { name: "Study", freq: 3, quantity: q.id });
  const date = `${dayjs().year()}-01-01`;
  await writeDailyFact(store, { date, operationId: "old", fact: { kind: "quantity", name: q.id, mode: "add", value: 12 } });
  const goalRel = await createGoal(store, { title: "Study words", year: dayjs().year(), status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "words", habitId: h.id } });
  expect((await readGoal(store, goalRel))?.metric?.source).toBe(`quantity:${q.id}`);
  expect(await readQuantityProgress(store, goalRel)).toMatchObject({ total: 12 });
  expect((await readHabitDefs(store)).find(d => d.id === h.id)).toMatchObject({ quantity: q.id, freq: 3 });
  expect(await readQuantityDefs(store)).toHaveLength(2);
});

it("connects an unbound habit and rejects stealing a bound quantity", async () => {
  const h = await upsertHabitDef(store, { name: "Travel" });
  const input = { title: "Trips", year: dayjs().year(), status: "active" as const, metric: { source: "quantity:new", target: 10 }, quantity: { unit: "times", habitId: h.id } };
  const goalRel = await createGoal(store, input);
  const q = (await readQuantityDefs(store)).find(q => q.goalRel === goalRel)!;
  expect((await readHabitDefs(store)).find(d => d.id === h.id)?.quantity).toBe(q.id);
  await expect(createGoal(store, { ...input, title: "Steal" })).rejects.toThrow(/owner|belong/i);
});

it("preserves existing BBDC mapping even when the habit has no quantity field", async () => {
  process.env.VAULT_PATH = dir; process.env.DATABASE_PATH = path.join(dir, "index.db");
  try {
    const q = await upsertQuantityDef(store, { name: "BBDC learned", unit: "words" });
    const h = await upsertHabitDef(store, { name: "Study" });
    const service = new BbdcService(path.join(dir, "app.db"), dir, path.join(dir, "index.db"));
    await service.bind({ habit: h.id, quantity: q.id });
    const before = service.status().binding;
    const goalRel = await createGoal(store, { title: "Words", year: dayjs().year(), status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "words", habitId: h.id } });
    expect((await readGoal(store, goalRel))?.metric?.source).toBe(`quantity:${q.id}`);
    expect(service.status().binding).toEqual(before);
    expect(await readQuantityDefs(store)).toHaveLength(2);
  } finally { delete process.env.VAULT_PATH; delete process.env.DATABASE_PATH; }
});

it("resumes a failed habit link after goal creation without duplicating its quantity", async () => {
  const h = await upsertHabitDef(store, { name: "Travel" });
  const setup = { operationId: randomUUID(), editing: false, input: { title: "Trips", year: dayjs().year(), status: "active" as const, metric: { source: "quantity:new", target: 10 }, quantity: { unit: "times", habitId: h.id } } };
  const update = store.updateText.bind(store);
  const spy = vi.spyOn(store, "updateText").mockImplementation((rel, transform, options) => {
    if (rel === "Personal/habits.json") return Promise.reject(new Error("habit disk failure"));
    return update(rel, transform, options);
  });
  await expect(saveGoalSetup(store, setup)).rejects.toThrow(/habit disk/);
  spy.mockRestore();
  const result = await saveGoalSetup(store, setup);
  expect(result.stage).toBe("complete");
  const q = (await readQuantityDefs(store)).find(q => q.goalRel === result.rel)!;
  expect((await readHabitDefs(store)).find(d => d.id === h.id)?.quantity).toBe(q.id);
  expect(await readQuantityDefs(store)).toHaveLength(2);
  const before = await store.readFile("Personal/habits.json");
  await saveGoalSetup(store, setup);
  expect(await store.readFile("Personal/habits.json")).toBe(before);
});

it("rejects unavailable habits and incompatible units before creating a goal or quantity", async () => {
  const q = await upsertQuantityDef(store, { name: "Words", unit: "words" });
  const h = await upsertHabitDef(store, { name: "Study", quantity: q.id });
  const input = { title: "Invalid", year: dayjs().year(), status: "active" as const, metric: { source: "quantity:new", target: 100 }, quantity: { unit: "yuan", habitId: h.id } };
  await expect(createGoal(store, input)).rejects.toThrow(/unit/i);
  await expect(createGoal(store, { ...input, quantity: { unit: "words", habitId: "h_missing1" } })).rejects.toThrow(/unavailable/i);
  expect(await readQuantityDefs(store)).toHaveLength(2);
  expect(await readGoal(store, `Personal/Goals/${dayjs().year()}/Invalid.md`)).toBeNull();
});
