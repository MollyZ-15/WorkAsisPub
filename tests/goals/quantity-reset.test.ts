import { afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, readGoal } from "@/lib/goals/goals";
import { readQuantityDefs } from "@/lib/quantities/definitions";
import { readQuantityProgress, writeQuantityProgress } from "@/lib/goals/quantity-progress";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { goalProgress } from "@/lib/goals/progress";
import { dailyRel } from "@/lib/vault/daily";
import { previewQuantitySync, confirmQuantitySync, updateQuantitySync } from "@/lib/quantities/sync";
import * as history from "@/lib/quantities/history";

let dir: string;
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

it.each(["15", "month-end"])("excludes old ledger identities, not new synced facts on the same month (%s)", async day => {
  dir = await mkdtemp(path.join(tmpdir(), "quantity-reset-"));
  const store = new VaultStore(dir);
  const rel = await createGoal(store, { title: "Words", year: dayjs().year(), status: "active", metric: { source: "quantity:new", target: 48 }, quantity: { unit: "个" } });
  const [q] = await readQuantityDefs(store);
  const month = dayjs().subtract(1, "month");
  const date = day === "15" ? month.format("YYYY-MM-15") : month.endOf("month").format("YYYY-MM-DD");
  const raw = `---\nquantities: {${q.id}: 12, other: 7}\nquantity_manual: {${q.id}: [{value: 12, mode: supplement}]}\n---\nOriginal ledger\n`;
  await store.updateText(dailyRel(date), () => raw);
  const snapshots = (await history.quantityHistory(store, q.id)).map(history.quantityRecordSnapshot);
  await expect(history.resetQuantityHistory(store, q.id, [])).rejects.toThrow(/changed/i);
  await history.resetQuantityHistory(store, q.id, snapshots);
  expect(await readQuantityProgress(store, rel)).toMatchObject({ total: 0, records: [], monthTotals: {} });
  expect(await goalProgress(store, path.join(dir, "index.db"), (await readGoal(store, rel))!, dayjs().format("YYYY-MM-DD"))).toMatchObject({ current: 0 });
  expect(await store.readFile(dailyRel(date))).toBe(raw);
  const rows = [{ date: month.endOf("month").format("YYYY-MM-DD"), value: 2 }];
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel: rel }, rows);
  expect(preview).toMatchObject({ before: 0, after: 2, overlap: 0 });
  await confirmQuantitySync(store, preview.token);
  await expect(history.resetQuantityHistory(store, q.id, (await history.quantityHistory(store, q.id)).map(history.quantityRecordSnapshot))).rejects.toThrow(/sync/i);
  await updateQuantitySync(store, "bbdc", async () => rows);
  expect(await readQuantityProgress(store, rel)).toMatchObject({ total: 2, records: [{ source: "bbdc", value: 2 }] });
  if (day === "15") expect(await store.readFile(dailyRel(date))).toBe(raw);
  else {
    const data = parseFrontmatter(await store.readFile(dailyRel(date))).data;
    expect(data.quantity_manual).toEqual({ [q.id]: [{ value: 12, mode: "supplement" }] });
    expect(data.quantities).toEqual({ [q.id]: 14, other: 7 });
  }
});

it("does not reconstruct excluded explicit entries as residuals, and counts new same-day manual records", async () => {
  dir = await mkdtemp(path.join(tmpdir(), "quantity-reset-"));
  const store = new VaultStore(dir);
  const rel = await createGoal(store, { title: "Savings", year: dayjs().year(), status: "active", metric: { source: "quantity:new", target: 48 }, quantity: { unit: "yuan" } });
  const [q] = await readQuantityDefs(store);
  const date = dayjs().format("YYYY-MM-DD");
  await writeQuantityProgress(store, { goalRel: rel, date, value: 12, mode: "add", operationId: "old" });
  const before = await store.readFile(dailyRel(date));
  await history.resetQuantityHistory(store, q.id, (await history.quantityHistory(store, q.id)).map(history.quantityRecordSnapshot));
  expect(await store.readFile(dailyRel(date))).toBe(before);
  expect(await readQuantityProgress(store, rel)).toMatchObject({ total: 0, records: [] });
  expect(await writeQuantityProgress(store, { goalRel: rel, date, value: 3, mode: "add", operationId: "new" })).toMatchObject({ total: 3, records: [{ id: "new", value: 3 }] });
});
