import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { dailyRel } from "@/lib/vault/daily";
import { DailyNotes } from "../vault/fact-fixture";
import { VaultStore } from "@/lib/vault/store";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { mergeBbdc } from "@/lib/bbdc/ledger";

let root: string, store: VaultStore, daily: DailyNotes;
const date = "2026-09-10";
const habit = "h_english1", words = "q_words001", pages = "q_pages001";
const binding = { account: "a", habit, quantity: words };
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "bbdc-ledger-")); store = new VaultStore(root); daily = new DailyNotes(store);
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [{ id: habit, name: "English" }] }));
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: words, name: "单词" }, { id: pages, name: "Pages" }] }));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
async function remote(learned: number, reviewed = 0) {
  await daily.ensure(date);
  await store.updateFrontmatter(dailyRel(date), d => mergeBbdc(d, binding, { date, learned, reviewed }));
}
const read = async () => parseFrontmatter(await store.readFile(dailyRel(date))).data;
it("replaces supplements with remote authority, preserves originals and adds only explicit extras", async () => {
  await daily.addQuantity(date, words, 20);
  await remote(10, 5); await remote(10, 5);
  expect((await read()).quantities).toEqual({ [words]: 10 });
  expect(await daily.addQuantity(date, words, 30)).toBe(10);
  expect(await daily.addQuantity(date, words, 2, "extra")).toBe(12);
  await remote(0);
  const d = await read();
  expect(d.quantities).toEqual({ [words]: 2 });
  expect(JSON.stringify(d.quantity_manual)).toContain('30');
  expect(d.habits).toEqual({ [habit]: false });
});
it("requires new words for automatic checks and preserves manual checks", async () => {
  await remote(1);
  expect((await read()).habits).toEqual({ [habit]: true });
  await remote(0, 9);
  expect((await read()).habits).toEqual({ [habit]: false });
  expect((await read()).quantities).toEqual({ [words]: 0 });
  await daily.checkHabit(date, habit, true);
  await remote(0, 9);
  expect((await read()).habits).toEqual({ [habit]: true });
  await remote(0, 0);
  expect((await read()).habits).toEqual({ [habit]: true });
  await daily.checkHabit(date, habit, false);
  expect((await read()).habits).toEqual({ [habit]: false });
});
it("preserves pre-existing manual checks and unrelated values", async () => {
  await daily.checkHabit(date, habit, true);
  await daily.addQuantity(date, pages, 4);
  await remote(3); await remote(0);
  expect((await read()).habits).toEqual({ [habit]: true });
  expect((await read()).quantities).toEqual({ [pages]: 4, [words]: 0 });
});
it("zero clears quantity-derived checks but not manual checks", async () => {
  await daily.addQuantity(date, words, 20);
  await daily.checkHabit(date, habit, true, undefined, `quantity:${words}`);
  await remote(0);
  expect((await read()).habits).toEqual({ [habit]: false });
});
