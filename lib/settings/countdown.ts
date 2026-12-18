import { DEFAULT_COUNTDOWN, parseCountdown, type Countdown } from "@/lib/dashboard/countdown";
import { readSetting, writeSetting } from "@/lib/settings/app-settings";

const KEY = "dashboard.countdown";

export function readCountdown(dbPath: string): Countdown {
  const raw = readSetting(dbPath, KEY);
  if (raw !== null) {
    try {
      return parseCountdown(JSON.parse(raw)) ?? DEFAULT_COUNTDOWN;
    } catch {
      // A malformed preference must not prevent the homepage from loading.
    }
  }
  return DEFAULT_COUNTDOWN;
}

export function saveCountdown(dbPath: string, countdown: Countdown): void {
  writeSetting(dbPath, KEY, JSON.stringify(countdown));
}
