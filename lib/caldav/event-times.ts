import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import type { TaskbookResponse, TaskPlan } from "../taskbook/types";
import type { RemoteItem } from "./ical";
import type { ItemMapping, State } from "./mapping";

/** Authoritative cached timed starts, Asia/Shanghai HH:mm; absent means unknown/all-day. */
export type EventTimes = Readonly<Record<string, string>>;
export type TaskbookCalendarResponse = TaskbookResponse & { eventTimes: EventTimes };

export function calendarAccount(db: Database.Database): string {
  let username: unknown;
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='integration_credentials'").get()) {
    const row = db.prepare("SELECT data FROM integration_credentials WHERE source='calendar'").get() as { data: string } | undefined;
    if (row) username = JSON.parse(row.data)?.username;
  }
  const account = typeof username === "string" && username.trim() ? username : process.env.CALDAV_USERNAME ?? "";
  return createHash("sha256").update(account.trim().toLowerCase()).digest("hex");
}

/** Persist only data already obtained by sync or an acknowledged remote write. */
export function cacheEventTime(db: Database.Database, mapping: ItemMapping, item: RemoteItem, account: string): void {
  db.prepare("DELETE FROM caldav_event_times WHERE plan_id=?").run(mapping.planId);
  if (mapping.kind !== "event" || item.uid !== mapping.uid || item.href !== mapping.objectHref || item.recurrenceId !== mapping.recurrenceId || item.allDay || !item.startDate || !item.startTime || !/^([01]\d|2[0-3]):[0-5]\d$/.test(item.startTime)) return;
  db.prepare(`INSERT INTO caldav_event_times (plan_id, account, collection_url, object_href, uid, recurrence_id, etag, start_date, start_time)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(mapping.planId, account, mapping.collectionUrl, item.href, item.uid, item.recurrenceId, item.etag, item.startDate, item.startTime);
}

/** Strictly local, read-only projection. Old databases are not migrated on GET. */
export function readEventTimes(dbPath: string, plans: readonly TaskPlan[]): EventTimes {
  if (!plans.length || !existsSync(dbPath)) return {};
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='caldav_event_times'").get()) return {};
    const row = db.prepare("SELECT data FROM caldav_connection WHERE id=1").get() as { data: string } | undefined;
    const state: State = row ? JSON.parse(row.data) : {};
    const selected = new Set((state.collections ?? []).filter(c => c.kind === "event" && state.selectedCollections?.includes(c.url)).map(c => c.url));
    const rows = db.prepare(`SELECT t.plan_id, t.collection_url, t.start_date, t.start_time FROM caldav_event_times t
      JOIN caldav_items m ON m.plan_id=t.plan_id AND m.kind='event'
      AND m.collection_url=t.collection_url AND m.object_href=t.object_href AND m.uid=t.uid
      AND m.recurrence_id IS t.recurrence_id AND m.etag=t.etag WHERE t.account=?`).all(calendarAccount(db)) as { plan_id: string; collection_url: string; start_date: string; start_time: string }[];
    const byId = new Map(plans.map(p => [p.id, p]));
    return Object.fromEntries(rows.filter(row => {
      const plan = byId.get(row.plan_id);
      return selected.has(row.collection_url) && plan?.schedule.precision === "day" && plan.schedule.start === row.start_date;
    }).map(row => [row.plan_id, row.start_time]));
  } catch {
    return {};
  } finally {
    db.close();
  }
}
