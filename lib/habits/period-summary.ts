import type { VaultStore } from "@/lib/vault/store";
import { openDb } from "@/lib/stats/db";
import { readHabitDefs } from "./definitions";
import { readQuantityDefs } from "@/lib/quantities/definitions";
import dayjs from "dayjs";
import { habitTarget, parseHabitFrequency } from "./frequency";

export interface HabitPeriodSummary {
  from: string;
  to: string;
  habits: {
    id: string;
    name: string;
    count: number;
    target: number | null;
    targetApproximate: boolean;
    archived: boolean;
    deleted: boolean;
    quantity?: { id: string; name: string; unit: string | null; total: number };
  }[];
}

/** Inclusive calendar dates, using the same final daily facts as habit detail. */
export async function habitPeriodSummary(store: VaultStore, dbPath: string, from: string, to: string): Promise<HabitPeriodSummary> {
  const defs = await readHabitDefs(store);
  const quantities = new Map((await readQuantityDefs(store)).map(def => [def.id, def]));
  const db = openDb(dbPath);
  try {
    return db.transaction(() => {
      const checks = new Map((db.prepare(
        "SELECT habit, SUM(CASE WHEN done = 1 THEN 1 ELSE 0 END) AS count FROM habit_checks WHERE date >= ? AND date <= ? GROUP BY habit",
      ).all(from, to) as { habit: string; count: number }[]).map(row => [row.habit, row.count]));
      const totals = new Map((db.prepare(
        "SELECT name, SUM(value) AS total FROM quantities WHERE date >= ? AND date <= ? GROUP BY name",
      ).all(from, to) as { name: string; total: number }[]).map(row => [row.name, row.total]));
      return { from, to, habits: defs.filter(def =>
        (!def.archived && !def.deleted) || checks.has(def.id) || (def.quantity && totals.has(def.quantity)),
      ).map(def => {
        const quantity = def.quantity ? quantities.get(def.quantity) : undefined;
        const { freqType } = parseHabitFrequency(def.freq, "tolerant");
        // No rule history exists: targets deliberately use the current definition.
        const targetApproximate = !def.weekdays?.length && !def.monthdays?.length && (
          freqType === "weekly" ? dayjs(to).diff(dayjs(from), "day") !== 6 :
            freqType === "monthly" && (from.slice(8) !== "01" || to !== dayjs(to).endOf("month").format("YYYY-MM-DD"))
        );
        return {
          id: def.id, name: def.name, count: checks.get(def.id) ?? 0,
          target: habitTarget(def, from, to), targetApproximate,
          archived: def.archived === true, deleted: def.deleted === true,
          ...(def.quantity ? { quantity: {
            id: def.quantity, name: quantity?.name ?? def.quantity, unit: quantity?.unit?.trim() || null,
            total: Number((totals.get(def.quantity) ?? 0).toFixed(4)),
          } } : {}),
        };
      }) };
    })();
  } finally { db.close(); }
}
