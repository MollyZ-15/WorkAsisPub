/** 趋势图布局纯函数：nice 值域、刻度、路径生成。无 React 依赖，可单测。 */

function niceStep(raw: number): number {
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 3.5 ? 2.5 : norm < 7 ? 5 : 10;
  return step * mag;
}

/** 数据域 → 对齐到干净步长的显示域；max===min 时人工撑开。 */
export function niceDomain(min: number, max: number): { lo: number; hi: number; step: number } {
  let lo = Math.min(min, max);
  let hi = Math.max(min, max);
  if (lo === hi) {
    const pad = Math.max(1, Math.abs(lo) * 0.1);
    lo -= pad;
    hi += pad;
  }
  const step = niceStep((hi - lo) / 3);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  if (hi <= lo) hi = lo + step;
  const fix = (v: number) => Number(v.toPrecision(12));
  return { lo: fix(lo), hi: fix(hi), step: fix(step) };
}

export function yTicks(lo: number, hi: number, step: number): number[] {
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2 && ticks.length < 8; v += step) ticks.push(Number(v.toPrecision(12)));
  return ticks;
}

export function formatTick(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e8) return `${Number((v / 1e8).toFixed(2))}亿`;
  if (abs >= 1e4) return `${Number((v / 1e4).toFixed(2))}万`;
  return String(Number(v.toFixed(2)));
}

/** 抽稀 X 轴标签下标：n <= max 全保留，否则均匀取 max 个，恒含首尾。 */
export function thinIndices(n: number, max = 6): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const out = new Set<number>();
  for (let i = 0; i < max; i++) out.add(Math.round((i * (n - 1)) / (max - 1)));
  return [...out].sort((a, b) => a - b);
}

/** Catmull-Rom 转三次贝塞尔的平滑折线路径。 */
export function smoothPath(pts: Array<{ x: number; y: number }>): string {
  if (!pts.length) return "";
  if (pts.length === 1) return `M${pts[0].x},${pts[0].y}`;
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += `C${c1x},${c1y} ${c2x},${c2y} ${p2.x},${p2.y}`;
  }
  return d;
}

export function linePath(pts: Array<{ x: number; y: number }>): string {
  return pts.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join("");
}

export function areaPath(pts: Array<{ x: number; y: number }>, baseY: number): string {
  if (pts.length < 2) return "";
  const first = pts[0];
  const last = pts[pts.length - 1];
  return `${smoothPath(pts)}L${last.x},${baseY}L${first.x},${baseY}Z`;
}

/** 柱：顶部两角圆角(r<=4)、底部直角；零高度给 2px 最小可视高度。 */
export function barPath(x: number, yTop: number, yBase: number, width: number): string {
  const h = Math.max(2, yBase - yTop);
  const y = yBase - h;
  const r = Math.min(4, width / 2, h / 2);
  return `M${x},${yBase}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${yBase}Z`;
}
