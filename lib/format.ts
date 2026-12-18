/** 数值展示:整数千分位分隔,小数保留一位。 */
export function formatCount(n: number): string {
  const v = Number.isInteger(n) ? String(n) : n.toFixed(1);
  return v.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
