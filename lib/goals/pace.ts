/**
 * 目标节奏:完成进度 vs 时间进度。纯函数,仪表盘卡片与目标详情共用。
 * 日期均为 YYYY-MM-DD(UTC 解析,差值比较不受时区影响)。
 */

export interface Pace {
  /** 时间进度,clamp 到 0..1 */
  time: number;
  /** 完成进度(封顶 1)− 时间进度 */
  diff: number;
  /** |diff| ≥ 5pp 时给出徽章;周期未开始时不给 */
  badge: { direction: "ahead" | "behind"; pp: number } | null;
}

export const PACE_THRESHOLD = 0.05;

/**
 * 周期时间占比(0..1),所有「进度 vs 时间」判断的唯一时间口径。
 * 退化周期(start ≥ end):未开始为 0,否则为 1。
 */
export function timeRatio(
  period: { start: string; end: string },
  today: string
): number {
  const total = Date.parse(period.end) - Date.parse(period.start);
  if (total <= 0) return today < period.start ? 0 : 1;
  const raw = (Date.parse(today) - Date.parse(period.start)) / total;
  return Math.min(Math.max(raw, 0), 1);
}

export function goalPace(
  progress: number,
  period: { start: string; end: string },
  today: string
): Pace {
  const time = timeRatio(period, today);
  const capped = Math.min(Math.max(progress, 0), 1);
  const diff = capped - time;
  // 阈值按整数 pp 判定,规避 0.5-0.45 之类的浮点尾差
  const pp = Math.round(diff * 100);
  let badge: Pace["badge"] = null;
  if (today >= period.start && Math.abs(pp) >= PACE_THRESHOLD * 100) {
    badge = { direction: pp > 0 ? "ahead" : "behind", pp: Math.abs(pp) };
  }
  return { time, diff, badge };
}
