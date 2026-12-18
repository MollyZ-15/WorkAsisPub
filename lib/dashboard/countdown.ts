import dayjs from "dayjs";
import { isValidDate } from "@/lib/date";

export type Countdown = { name: string; date: string };

export const DEFAULT_COUNTDOWN: Countdown = { name: "Dubby is Free", date: "2032-01-01" };
export const COUNTDOWN_NAME_LIMIT = 32;

export function parseCountdown(value: unknown): Countdown | null {
  if (!value || typeof value !== "object" || !("name" in value) || !("date" in value)) return null;
  const { name, date } = value;
  if (typeof name !== "string" || typeof date !== "string") return null;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > COUNTDOWN_NAME_LIMIT || /[\r\n]/.test(trimmed) || !isValidDate(date)) return null;
  return { name: trimmed, date };
}

const numberFormat = new Intl.NumberFormat("zh-CN");

export function countdownLabel(today: string, targetDate: string): string {
  const days = dayjs(targetDate).diff(today, "day");
  if (days === 0) return "目标日就是今天";
  const count = numberFormat.format(Math.abs(days));
  return days < 0 ? `已过 ${count} 天` : `${count} 天`;
}

export function countdownDetail(today: string, targetDate: string): string {
  if (targetDate <= today) return countdownLabel(today, targetDate);
  const start = dayjs(today);
  const target = dayjs(targetDate);
  const months = target.diff(start, "month");
  const years = Math.floor(months / 12);
  const days = target.diff(start.add(months, "month"), "day");
  const parts = [[years, "年"], [months % 12, "个月"], [days, "天"]] as const;
  return `还剩 ${parts.filter(([n]) => n > 0).map(([n, unit]) => `${n} ${unit}`).join(" ")}`;
}
