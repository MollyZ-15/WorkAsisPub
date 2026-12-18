/** 本层所有日期一律为 Asia/Shanghai 的 YYYY-MM-DD,时间为 HH:mm。 */
const SHANGHAI_OFFSET_MS = 8 * 3600_000;

/** 任意时刻对应的上海日历日。 */
export function toShanghaiDate(d: Date): string {
  return new Date(d.getTime() + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}

/** now 所在的上海「今天」。 */
export function shanghaiToday(now: Date): string {
  return toShanghaiDate(now);
}

/** 上海墙钟(date=YYYY-MM-DD,time=HH:mm,缺省 00:00)对应的绝对时刻。 */
export function fromShanghai(date: string, time?: string): Date {
  return new Date(`${date}T${time ?? "00:00"}:00+08:00`);
}
