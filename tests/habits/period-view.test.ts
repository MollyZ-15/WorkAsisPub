import { beforeEach, afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { rebuildIndex } from "@/lib/stats/habits";
import { habitsView } from "@/lib/habits/view";
import { writeDailyFact } from "@/lib/vault/records";
import { habitDetailView } from "@/lib/habits/detail";
let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "habit-period-")); });
afterEach(() => rm(dir, { recursive: true, force: true }));
it("exposes quantity totals and real weekly/monthly period counts", async () => {
  const store = new VaultStore(dir), db = path.join(dir, "index.db");
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [{ id: "h_read0001", name: "read", freq: 3, quantity: "q_words001" }, { id: "h_walk0001", name: "walk", freq: { type: "monthly", count: 8 } }] }));
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: "q_words001", name: "words" }] }));
  await writeDailyFact(store, { date: "2026-01-10", operationId: "one", fact: { kind: "quantity", name: "q_words001", value: 8, mode: "add" } });
  await rebuildIndex(store, db);
  expect(await habitsView(store, db, "2026-01-10")).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "read", quantity: "q_words001", quantityTotal: 8, periodCount: 1, periodTarget: 3, periodKind: "weekly" }),
    expect.objectContaining({ name: "walk", periodCount: 0, periodTarget: 8, periodKind: "monthly" }),
  ]));
  expect(await habitDetailView(store, db, "h_read0001", "month", "2026-01-10")).toMatchObject({ quantity: "q_words001", quantityTotal: 8, doneToday: true, today: "2026-01-10" });
});
