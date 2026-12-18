import dayjs, { type Dayjs } from "dayjs";

export type HabitFreq = "daily" | number | { type: "daily" | "weekly" | "monthly"; count?: number };
export type HabitSchedule = { freq?: HabitFreq; weekdays?: number[]; monthdays?: number[] };

/** Inclusive dates; flexible partial periods are rounded only after summing. */
export function habitTarget(def: HabitSchedule, start: string, end: string): number | null {
  const valid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).isValid() && dayjs(value).format("YYYY-MM-DD") === value;
  if (!valid(start) || !valid(end) || start > end) return null;
  const first = dayjs(start);
  const last = dayjs(end);
  if (def.weekdays?.length || def.monthdays?.length) {
    let count = 0;
    for (let day = first; !day.isAfter(last); day = day.add(1, "day")) {
      if (dueOn(def, day)) count++;
    }
    return count;
  }
  const { freqType, freqCount } = parseHabitFrequency(def.freq, "tolerant");
  const days = last.diff(first, "day") + 1;
  if (freqType === "daily") return days;
  if (freqType === "weekly") return Math.ceil(days * freqCount / 7);
  let total = 0;
  for (let day = first; !day.isAfter(last); day = day.startOf("month").add(1, "month")) {
    const monthEnd = day.endOf("month").startOf("day");
    const to = monthEnd.isAfter(last) ? last : monthEnd;
    total += (to.diff(day, "day") + 1) * freqCount / day.daysInMonth();
  }
  return Math.ceil(total - 1e-10);
}

/** Flexible schedules allow execution on any day; fixed schedules name due days. */
export function dueOn(def: HabitSchedule, date: string | Dayjs): boolean {
  const day = dayjs(date);
  if (def.weekdays?.length) return def.weekdays.includes((day.day() + 6) % 7);
  if (def.monthdays?.length) return def.monthdays.some(d => Math.min(d, day.daysInMonth()) === day.date());
  return true;
}

export function validateHabitSchedule(value: { freq?: unknown; weekdays?: unknown; monthdays?: unknown }): string | null {
  for (const [key, min, max] of [["weekdays", 0, 6], ["monthdays", 1, 31]] as const) {
    const days = value[key];
    if (days !== undefined && (!Array.isArray(days) || days.some(d => !Number.isInteger(d) || d < min || d > max))) return `Invalid ${key}`;
  }
  const modes = Number(value.freq !== undefined) + Number(Array.isArray(value.weekdays) && value.weekdays.length > 0) + Number(Array.isArray(value.monthdays) && value.monthdays.length > 0);
  return modes > 1 ? "Conflicting habit schedules" : null;
}
type Frequency = { freqType: "daily" | "weekly" | "monthly"; freqCount: number };

export function parseHabitFrequency(freq: unknown, mode: "strict"): HabitFreq | null;
export function parseHabitFrequency(freq: unknown, mode: "tolerant"): Frequency;
export function parseHabitFrequency(freq: unknown, mode: "strict" | "tolerant"): HabitFreq | Frequency | null {
  const strict = mode === "strict";
  const daily: Frequency = { freqType: "daily", freqCount: 1 };
  if (freq === "daily") return strict ? "daily" : daily;
  if (typeof freq === "number" && Number.isFinite(freq) && freq > 0 && (!strict || Number.isInteger(freq))) {
    return strict ? freq : { freqType: "weekly", freqCount: Math.round(freq) };
  }
  if (typeof freq === "object" && freq !== null && !Array.isArray(freq)) {
    const { type, count } = freq as Record<string, unknown>;
    if (type === "daily" || type === "weekly" || type === "monthly") {
      if (strict) {
        if (count === undefined) return { type };
        if (typeof count === "number" && Number.isInteger(count) && count > 0) return { type, count };
      } else {
        return type === "daily" ? daily : { freqType: type, freqCount: typeof count === "number" && count > 0 ? Math.round(count) : 1 };
      }
    }
  }
  return strict ? null : daily;
}
