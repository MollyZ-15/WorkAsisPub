import type Database from "better-sqlite3";
import { openDb } from "./db";
import { readDailyFacts, isDailyMap } from "../vault/daily-schema";
import { parseFrontmatter } from "../vault/frontmatter";
import { readHabitDefs } from "../habits/definitions";
import { readQuantityDefs } from "../quantities/definitions";
import { completionSources, completionNotes } from "../habits/completion-sources";
import type { VaultStore } from "../vault/store";

/** Caller owns the SQLite transaction. Only this day's projection is replaced. */
export function projectDay(db: Database.Database, date: string, data: Record<string, unknown>, habitIds: Set<string>, quantityIds: Set<string>) {
  const facts = readDailyFacts(data);
  // Valid source-only records also establish dated history, including all-false sources.
  for (const [id, sources] of Object.entries(isDailyMap(data.habit_sources) ? data.habit_sources : {})) {
    if (!Object.hasOwn(facts.habits, id) && isDailyMap(sources) && Object.values(sources).every(value => typeof value === "boolean")) {
      facts.habits[id] = Object.values(sources).some(value => value === true);
    }
  }
  db.prepare("DELETE FROM habit_checks WHERE date = ?").run(date);
  db.prepare("DELETE FROM quantities WHERE date = ?").run(date);
  db.prepare("DELETE FROM habit_completion WHERE date = ?").run(date);
  const check = db.prepare("INSERT INTO habit_checks (date, habit, done, note) VALUES (?, ?, ?, ?)");
  const completion = db.prepare("INSERT INTO habit_completion VALUES (?, ?, ?, ?)");
  for (const [id, done] of Object.entries(facts.habits)) {
    if (!habitIds.has(id)) continue;
    check.run(date, id, Number(done), facts.habit_notes[id] ?? null);
    completion.run(date, id, JSON.stringify(completionSources(data, id)), JSON.stringify(completionNotes(data, id)));
  }
  const quantity = db.prepare("INSERT INTO quantities VALUES (?, ?, ?)");
  for (const [id, value] of Object.entries(facts.quantities)) if (quantityIds.has(id)) quantity.run(date, id, value);

  const affected = new Set((db.prepare("SELECT id FROM event_entries WHERE date = ?").all(date) as { id: string }[]).map(row => row.id));
  db.prepare("DELETE FROM event_entries WHERE date = ?").run(date);
  for (const event of Array.isArray(data.events) ? data.events : []) {
    if (!event || typeof event !== "object" || ![event.id, event.type, event.title, event.start].every(value => typeof value === "string")) continue;
    const row = [event.id, event.type, event.title, event.start,
      typeof event.end === "string" ? event.end : null,
      Array.isArray(event.people) && event.people.every((p: unknown) => typeof p === "string") ? JSON.stringify(event.people) : null,
       typeof event.note === "string" ? event.note : null,
       typeof event.goalId === "string" ? event.goalId : null];
    db.prepare("INSERT OR IGNORE INTO event_entries VALUES (?, ?, ?)").run(date, event.id, JSON.stringify(row));
    affected.add(event.id);
  }
  for (const id of affected) {
    db.prepare("DELETE FROM events WHERE id = ?").run(id);
    const candidates = db.prepare("SELECT date, payload FROM event_entries WHERE id = ? ORDER BY date").all(id) as { date: string; payload: string }[];
    const winner = candidates.find(entry => JSON.parse(entry.payload)[3] === entry.date) ?? candidates[0];
    if (winner) {
      const row = JSON.parse(winner.payload);
      db.prepare("INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(...row.slice(0, 7), row[7] ?? null);
    }
  }
}

export async function indexSavedDay(store: VaultStore, dbPath: string, date: string, raw: string) {
  const habitIds = new Set((await readHabitDefs(store)).map(def => def.id));
  const quantityIds = new Set((await readQuantityDefs(store)).map(def => def.id));
  const { data } = parseFrontmatter(raw);
  const db = openDb(dbPath);
  try { db.transaction(() => projectDay(db, date, data, habitIds, quantityIds))(); }
  finally { db.close(); }
}

export function indexedDay(dbPath: string, date: string) {
  const db = openDb(dbPath);
  try {
    const habits = Object.fromEntries((db.prepare("SELECT habit, done FROM habit_checks WHERE date = ?").all(date) as { habit: string; done: number }[]).map(row => [row.habit, row.done === 1]));
    const quantities = Object.fromEntries((db.prepare("SELECT name, value FROM quantities WHERE date = ?").all(date) as { name: string; value: number }[]).map(row => [row.name, row.value]));
    const sources = Object.fromEntries((db.prepare("SELECT habit, sources FROM habit_completion WHERE date = ?").all(date) as { habit: string; sources: string }[]).map(row => [row.habit, JSON.parse(row.sources) as string[]]));
    return { habits, quantities, sources };
  } finally { db.close(); }
}

export function indexedCompletion(dbPath: string, habit: string) {
  const db = openDb(dbPath);
  try {
    return (db.prepare("SELECT date, sources, notes FROM habit_completion WHERE habit = ? ORDER BY date").all(habit) as { date: string; sources: string; notes: string }[])
      .map(row => ({ date: row.date, sources: JSON.parse(row.sources) as string[], notes: JSON.parse(row.notes) as string[] }));
  } finally { db.close(); }
}
