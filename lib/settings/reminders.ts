import { openSettingsDb, setProfileValue } from "./profile";

const prefix = "calendarReminderHidden:";

export function hiddenCalendarReminders(dbPath: string): string[] {
  const db = openSettingsDb(dbPath);
  try {
    const rows = db.prepare("SELECT key FROM app_settings WHERE key GLOB ? ORDER BY key").all(`${prefix}*`) as { key: string }[];
    return rows.map(row => row.key.slice(prefix.length));
  } finally { db.close(); }
}

export function setCalendarReminderHidden(dbPath: string, id: string, hidden: boolean): void {
  if (typeof id !== "string" || !id.trim() || id.length > 256 || /[\x00-\x1f\x7f]/.test(id) || typeof hidden !== "boolean")
    throw new Error("Invalid reminder preference");
  // One key per item: independent hides never replace another item's preference.
  setProfileValue(dbPath, `${prefix}${id}`, hidden ? "true" : "");
}
