/**
 * 迷你日历的区间选择状态机（纯函数，组件无关）。
 *
 * 状态只有 anchor（第一次点选的锚点）。规则：
 * - 无 anchor（含区间已成形后）→ 本次点选成为 anchor，产出单日区间 (d, d)
 * - 有 anchor → 产出 (min(anchor, d), max(anchor, d))，anchor 清空
 *
 * 「单日点一下即完成、再点扩区间、早晚自动互换、成形后再点重新锚定」
 * 全部由这两条规则组合出来；anchor 为 null 同时承担「idle」与「complete」，
 * 因为这两种状态下下一次点选的语义相同。
 */
export interface RangeSelectState {
  anchor: string | null;
}

export interface RangeSelection {
  start: string;
  end: string;
}

export function reduceRangeSelect(
  state: RangeSelectState,
  date: string,
): { next: RangeSelectState; range: RangeSelection } {
  if (state.anchor === null) {
    return { next: { anchor: date }, range: { start: date, end: date } };
  }
  const [start, end] =
    state.anchor <= date ? [state.anchor, date] : [date, state.anchor];
  return { next: { anchor: null }, range: { start, end } };
}
