import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import Database from "better-sqlite3";
import { BbdcService } from "@/lib/bbdc/service";
import { VaultStore } from "@/lib/vault/store";
import { upsertHabitDef } from "@/lib/habits/definitions";
import { upsertQuantityDef } from "@/lib/quantities/definitions";
import { dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { habitStats } from "@/lib/stats/habits";
import { manualQuantity, sourceCheck } from "@/lib/bbdc/ledger";

const parent = os.tmpdir();
it("native adapter drives diagnosis, confirmed import, repeat, zero correction and shared habit statistics", async () => {
  const root = await mkdtemp(path.join(parent, "bbdc-native-"));
  try {
    let now = new Date("2026-09-11T06:00:00Z"), zero = false;
    const store = new VaultStore(path.join(root, "vault")), index = path.join(root, "stats.db");
    const habit = await upsertHabitDef(store, { name: "Study" });
    const quantity = await upsertQuantityDef(store, { name: "Words" });
    const service = new BbdcService(path.join(root, "app.db"), path.join(root, "vault"), index, async input => Response.json({ result_code: 200, data_body: {
      currentTimeMillis: now.getTime(), learnList: String(input).includes("?sid=") ? [
        { date: "09-10", learnNum: zero ? 0 : 5, reviewNum: 0 },
        { date: "今日", learnNum: 0, reviewNum: 12 },
      ] : [],
    } }), () => now);
    await service.configureUserId("12345678");
    const preview = await service.diagnose();
    expect(preview.success).toBe(true);
    expect(await store.listFiles("Daily")).toEqual([]);
    expect(service.status()).toMatchObject({ requiresConfirmation: true, verification: "records-distinct-from-anonymous", upstreamVerified: false });
    await service.confirm({ token: preview.token!, habit: habit.id, quantity: quantity.id });
    expect(await store.listFiles("Daily")).toHaveLength(2);
    const read = async () => parseFrontmatter(await store.readFile(dailyRel("2026-09-10"))).data;
    await store.updateFrontmatter(dailyRel("2026-09-10"), data => {
      manualQuantity(data, quantity.id, 5, "supplement");
      manualQuantity(data, quantity.id, 2, "extra");
      sourceCheck(data, habit.id, true);
    });
    now = new Date(now.getTime() + 1800_000); await service.sync();
    expect((await read()).quantities).toEqual({ [quantity.id]: 7 });
    expect(habitStats(index, habit.id, "month", "2026-09-11").yearCount).toBe(1);
    const db = new Database(index, { readonly: true });
    try { expect(db.prepare(`SELECT SUM(value) AS total FROM quantities WHERE name='${quantity.id}'`).get()).toEqual({ total: 7 }); }
    finally { db.close(); }
    zero = true; now = new Date(now.getTime() + 1800_000); await service.sync();
    expect((await read()).quantities).toEqual({ [quantity.id]: 2 });
    expect((await read()).habits).toEqual({ [habit.id]: true });
    expect(JSON.stringify(service.status())).not.toContain("12345678");
    await service.disconnect();
    expect(service.status().configured).toBe(false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it.skipIf(!process.env.BBDC_LIVE_USER_ID)("live owner-only read and disposable vault import (explicit opt-in)", async () => {
  const root = await mkdtemp(path.join(parent, "bbdc-live-"));
  try {
    const store = new VaultStore(path.join(root, "vault")), index = path.join(root, "stats.db");
    let now = new Date();
    const service = new BbdcService(path.join(root, "app.db"), path.join(root, "vault"), index, fetch, () => now);
    const habit = await upsertHabitDef(store, { name: "Study" });
    const quantity = await upsertQuantityDef(store, { name: "Words" });
    await service.configureUserId(process.env.BBDC_LIVE_USER_ID);
    const preview = await service.diagnose();
    expect(preview.success).toBe(true);
    if (!preview.success) throw new Error(preview.error);
    expect(await store.listFiles("Daily")).toEqual([]);
    await service.confirm({ token: preview.token, habit: habit.id, quantity: quantity.id });
    const before = await Promise.all((await store.listFiles("Daily")).map(file => store.readFile(file)));
    now = new Date(now.getTime() + 1800_000); await service.sync();
    expect(service.status().failure).toBeNull();
    expect(await Promise.all((await store.listFiles("Daily")).map(file => store.readFile(file)))).toEqual(before);
    const db = new Database(index, { readonly: true });
    try {
      const sum = db.prepare(`SELECT SUM(value) AS total FROM quantities WHERE name='${quantity.id}'`).get();
      expect(sum).toEqual({ total: preview.records.reduce((n, row) => n + row.learned, 0) });
      console.info("BBDC live temporary-vault evidence", { count: preview.count, from: preview.from, to: preview.to, quantity: sum, checks: habitStats(index, habit.id, "year", preview.to!).yearCount, repeated: true, productionWrites: false });
    } finally { db.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);
