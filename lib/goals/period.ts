/**
 * 目标周期校验（客户端与服务端共用一套口径，见 goals.ts 的 validateNewGoal）。
 *
 * 不能用 dayjs.isValid()：dayjs 与 Date.parse 都会把「2026-04-31」顺延成
 * 「2026-05-01」，只有 toISOString 往返比对才能识别不存在的日期。
 * 而浏览器的日期输入框遇到不存在的日期会直接把值吞成空串——
 * 所以空串与「不存在的日期」对用户是同一件事，共用一条提示。
 */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(date: string): boolean {
  if (!DATE_RE.test(date)) return false;
  const parsed = Date.parse(date);
  return (
    Number.isFinite(parsed) &&
    new Date(parsed).toISOString().slice(0, 10) === date
  );
}

/** 返回错误文案；周期合法时返回 null。 */
export function goalPeriodError(start: string, end: string): string | null {
  if (!isRealDate(start) || !isRealDate(end))
    return "目标周期里有不存在的日期（如 4 月 31 日），请重新选择";
  if (start > end) return "周期开始不能晚于结束";
  return null;
}
