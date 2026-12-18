type Data = Record<string, unknown>;
export const isDailyMap = (value: unknown): value is Data =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Mutable ledger access is fail-closed; readers below tolerate malformed data. */
export function dailyMap(data: Data, key: string): Data {
  const value = data[key];
  if (value === undefined) return data[key] = {};
  if (!isDailyMap(value)) throw new Error(`Invalid ${key} map`);
  return value;
}

export function hasDailyEntry(data: Data, key: string, name: string): boolean {
  return isDailyMap(data[key]) && Object.hasOwn(data[key], name);
}

export function dailyManualRecords(data: Data, name: string): Array<{ value: number; mode: "supplement" | "extra" }> {
  const manual = dailyMap(data, "quantity_manual");
  if (!Object.hasOwn(manual, name)) {
    const previous = dailyMap(data, "quantities")[name];
    manual[name] = typeof previous === "number" ? [{ value: previous, mode: "supplement" }] : [];
  }
  if (!Array.isArray(manual[name])) throw new Error("Invalid quantity ledger");
  return manual[name] as Array<{ value: number; mode: "supplement" | "extra" }>;
}

export function readDailyFacts(data: Data) {
  const map = (key: string) => isDailyMap(data[key]) ? data[key] : {};
  return {
    habits: Object.fromEntries(Object.entries(map("habits")).map(([key, value]) => [key, value === true])),
    habit_notes: Object.fromEntries(Object.entries(map("habit_notes")).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
    quantities: Object.fromEntries(Object.entries(map("quantities")).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]))),
  };
}

export function readDailySources(data: Data, name: string): Record<string, boolean> {
  const ledger = data.habit_sources;
  if (!isDailyMap(ledger) || !Object.hasOwn(ledger, name) || !isDailyMap(ledger[name])) return {};
  return Object.fromEntries(Object.entries(ledger[name]).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
}

export function validateDailyFacts(data: Data): void {
  for (const key of ["habits", "habit_notes", "quantities", "habit_sources", "quantity_manual", "quantity_bbdc"]) {
    if (data[key] !== undefined && !isDailyMap(data[key])) throw new Error(`Invalid ${key} map`);
  }
  for (const [key, type] of [["habits", "boolean"], ["habit_notes", "string"], ["quantities", "number"]]) {
    if (Object.values(data[key] as Data ?? {}).some(value => typeof value !== type || (type === "number" && !Number.isFinite(value)))) throw new Error("Invalid Daily fact values");
  }
  if (Object.values(data.habit_sources as Data ?? {}).some(sources => !isDailyMap(sources) || Object.values(sources).some(value => typeof value !== "boolean"))) throw new Error("Invalid habit_sources values");
}
