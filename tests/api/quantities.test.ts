import { beforeEach, afterEach, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST } from "@/app/api/quantities/route";
import { POST as check } from "@/app/api/habits/route";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { upsertHabitDef } from "@/lib/habits/definitions";
import { upsertQuantityDef } from "@/lib/quantities/definitions";
import { habitsView } from "@/lib/habits/view";
let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "quantity-api-")); process.env.VAULT_PATH = dir; process.env.DATABASE_PATH = path.join(dir, "index.db"); });
afterEach(async () => { delete process.env.VAULT_PATH; delete process.env.DATABASE_PATH; delete process.env.APP_DB_PATH; await rm(dir, { recursive: true, force: true }); });
const date = "2026-01-10";
const request = (body: unknown) => new Request("http://test/api/quantities", { method: "POST", body: JSON.stringify(body) });
it("resolves quantity display metadata while retaining IDs and indexed totals", async () => {
  const store = new VaultStore(dir);
  const quantity = await upsertQuantityDef(store, { name: "Vocabulary", unit: "words" });
  await upsertHabitDef(store, { name: "Read", quantity: quantity.id });
  expect((await POST(request({ name: quantity.id, date, mode: "add", value: 12, operationId: "labels" }))).status).toBe(200);
  const view = await habitsView(store, path.join(dir, "index.db"), date);
  expect(view[0]).toMatchObject({ quantity: quantity.id, quantityName: "Vocabulary", quantityUnit: "words", quantityTotal: 12 });
  expect(parseFrontmatter(await store.readFile(dailyRel(date))).data.quantities).toEqual({ [quantity.id]: 12 });
});
it("rejects managed quantity edits but allows manual habit edits without overwriting sources or totals", async () => {
  const store = new VaultStore(dir);
  const quantity = await upsertQuantityDef(store, { name: "words" });
  const habit = await upsertHabitDef(store, { name: "read" });
  const raw = `---\nquantities: {${quantity.id}: 20}\nquantity_bbdc: {${quantity.id}: 20}\nhabits: {${habit.id}: true}\nhabit_sources: {${habit.id}: {bbdc: true, manual: false}}\n---\nkeep\n`;
  await store.updateText(dailyRel(date), () => raw);
  for (const mode of ["add", "replace"]) {
    const response = await POST(request({ name: quantity.id, date, mode, value: 1, operationId: mode }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/source.managed/);
  }
  expect(await store.readFile(dailyRel(date))).toBe(raw);
  for (const done of [true, false]) {
    const before = await store.readFile(dailyRel(date));
    expect((await check(request({ name: habit.id, date, done }))).status).toBe(done ? 200 : 409);
    if (!done) expect(await store.readFile(dailyRel(date))).toBe(before);
    const { data, body } = parseFrontmatter(await store.readFile(dailyRel(date)));
    expect(data.habits).toEqual({ [habit.id]: true });
    expect(data.habit_sources).toEqual({ [habit.id]: { bbdc: true, manual: true } });
    expect(data.quantities).toEqual({ [quantity.id]: 20 });
    expect(data.quantity_bbdc).toEqual({ [quantity.id]: 20 });
    expect(body).toBe("keep\n");
  }
});
it.each(["add", "replace"])("rejects %s linked to a managed habit even without a quantity ledger", async mode => {
  const store = new VaultStore(dir);
  const quantity = await upsertQuantityDef(store, { name: "words" });
  const habit = await upsertHabitDef(store, { name: "read", quantity: quantity.id });
  const raw = `---\nquantities: {${quantity.id}: 20}\nhabits: {${habit.id}: true}\nhabit_sources: {${habit.id}: {manual: true}}\n---\nkeep\n`;
  await store.updateText(dailyRel(date), () => raw);
  const response = await POST(request({ name: quantity.id, date, mode, value: 1, operationId: mode }));
  expect(response.status).toBe(409);
  expect((await response.json()).error).toMatch(/source.managed/);
  expect(await store.readFile(dailyRel(date))).toBe(raw);
});
it("requires a stable operation ID and exposes the current total on replay", async () => {
  const quantity = await upsertQuantityDef(new VaultStore(dir), { name: "words" });
  const input = { name: quantity.id, date, mode: "add", value: 3, operationId: "one" };
  expect((await POST(request({ ...input, operationId: undefined }))).status).toBe(400);
  expect(await (await POST(request(input))).json()).toMatchObject({ total: 3, replayed: false });
  expect(await (await POST(request(input))).json()).toMatchObject({ total: 3, replayed: true });
  expect((await POST(request({ ...input, value: 8 }))).status).toBe(409);
});
it("habit POST accepts absolute state with replay receipts and rejects future dates", async () => {
  const habit = await upsertHabitDef(new VaultStore(dir), { name: "read" });
  const input = { name: habit.id, date, operationId: "one", done: false };
  expect((await check(request(input))).status).toBe(200);
  expect((await check(request({ ...input, done: true, operationId: "two" }))).status).toBe(200);
  expect((await check(request(input))).status).toBe(200);
  expect(parseFrontmatter(await new VaultStore(dir).readFile(dailyRel(date))).data.habits).toEqual({ [habit.id]: true });
  expect((await check(request({ ...input, date: "2999-01-01" }))).status).toBe(400);
});
it("reports saved-but-refresh-failed and retry rebuilds without a second increment", async () => {
  const quantity = await upsertQuantityDef(new VaultStore(dir), { name: "words" });
  const blocker = path.join(dir, "not-a-directory");
  await writeFile(blocker, "blocked");
  process.env.APP_DB_PATH = path.join(dir, "app.db");
  process.env.DATABASE_PATH = path.join(blocker, "index.db");
  const input = { name: quantity.id, date, mode: "add", value: 3, operationId: "recover" };
  const failed = await POST(request(input));
  expect(failed.status).toBe(503);
  expect(await failed.json()).toMatchObject({ saved: true, refreshFailed: true, total: 3 });
  process.env.DATABASE_PATH = path.join(dir, "index.db");
  const retry = await POST(request(input));
  expect(await retry.json()).toEqual({ total: 3, replayed: true });
});
