import type { RecordDay } from "./client";
import { dailyMap as map, dailyManualRecords as manualRecords } from "../vault/daily-schema";

type Data = Record<string, unknown>;
export type Binding = { account: string; habit: string; quantity: string };
export function sourceCheck(data: Data, habit: string, done: boolean, source = "manual") {
  const habits = map(data, "habits");
  const all = map(data, "habit_sources");
  if (!Object.hasOwn(all, habit)) all[habit] = { manual: habits[habit] === true };
  const sources = map(all, habit);
  sources[source] = done;
  habits[habit] = Object.values(sources).some(value => value === true);
}
function total(data: Data, name: string): number {
  const records = manualRecords(data, name);
  const authority = map(data, "quantity_bbdc")[name];
  const base = typeof authority === "number" ? authority : records.filter(r => r.mode === "supplement").reduce((n, r) => n + r.value, 0);
  const value = base + records.filter(r => r.mode === "extra").reduce((n, r) => n + r.value, 0);
  map(data, "quantities")[name] = value;
  return value;
}
export function manualQuantity(data: Data, name: string, value: number, mode: "supplement" | "extra") {
  if (!Number.isFinite(value)) throw new Error("Invalid quantity");
  manualRecords(data, name).push({ value, mode });
  return total(data, name);
}
export function mergeBbdc(data: Data, binding: Binding, row: RecordDay) {
  manualRecords(data, binding.quantity);
  const sources = map(data, "bbdc");
  sources[binding.account] = { ...row, habit: binding.habit, quantity: binding.quantity };
  map(data, "quantity_bbdc")[binding.quantity] = row.learned;
  const effective = total(data, binding.quantity);
  const checks = map(data, "habit_sources");
  for (const habit of Object.keys(checks)) {
    if (Object.hasOwn(map(checks, habit), `quantity:${binding.quantity}`)) sourceCheck(data, habit, effective > 0, `quantity:${binding.quantity}`);
  }
  sourceCheck(data, binding.habit, row.learned > 0, "bbdc");
}
