"use client";

import { useEffect, useId, useRef, useState } from "react";
import dayjs from "dayjs";
import type { JournalSeries } from "@/lib/goals/journal";
import { areaPath, barPath, formatTick, linePath, niceDomain, smoothPath, thinIndices, yTicks } from "@/lib/goals/trend-layout";

export type ChartKind = "area" | "line" | "bar";
const KINDS: Array<{ value: ChartKind; label: string }> = [
  { value: "area", label: "曲线" },
  { value: "line", label: "折线" },
  { value: "bar", label: "柱状" },
];
const W = 600, H = 200, PAD_L = 44, PAD_R = 16, PAD_T = 14, PAD_B = 26;
const PLOT_W = W - PAD_L - PAD_R, PLOT_H = H - PAD_T - PAD_B;

function storedKind(name: string): ChartKind | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const v = localStorage.getItem(`trend-chart-kind:${name}`);
    return v === "area" || v === "line" || v === "bar" ? v : null;
  } catch { return null; }
}

/** 百分比定位，截掉浮点尾巴。 */
const pct = (v: number) => Number(v.toFixed(4));

/**
 * 单指标趋势图:SVG 只画图形,文字全部在 HTML 层,
 * 不随 preserveAspectRatio 拉伸。曲线(平滑+渐变面积)/折线(圆点)/柱状三种图型,
 * 选择按指标名记入 localStorage。
 */
export default function TrendChart({ series, presentation, defaultKind }: { series: JournalSeries; presentation?: "taskbook"; defaultKind?: ChartKind }) {
  const taskbook = presentation === "taskbook";
  const [kind, setKind] = useState<ChartKind>(() => defaultKind ?? storedKind(series.name) ?? "area");
  const [selection, setSelection] = useState<{ index: number; pinned: boolean } | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const tooltipId = useId();
  const gradientId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const tooltip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!taskbook || !selection) return;
    function position() {
      const anchor = container.current?.querySelector(`[aria-describedby="${tooltipId}"]`);
      const tip = tooltip.current;
      if (!anchor || !tip) return;
      const rect = anchor.getBoundingClientRect();
      tip.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - tip.offsetWidth - 12))}px`;
      tip.style.top = `${Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - tip.offsetHeight - 12))}px`;
    }
    position();
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => { window.removeEventListener("scroll", position, true); window.removeEventListener("resize", position); };
  }, [taskbook, selection, tooltipId]);
  useEffect(() => {
    function dismiss(event: PointerEvent | KeyboardEvent) {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !container.current?.contains(event.target as Node)) setSelection(null);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, []);
  const points = [...series.points].sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) return null;
  const values = points.map(p => p.value);
  const { lo, hi, step } = niceDomain(Math.min(...values), Math.max(...values));
  const ticks = yTicks(lo, hi, step);
  const tickY = (t: number) => PAD_T + (1 - (t - lo) / (hi - lo)) * PLOT_H;
  const xs = points.map((_, i) => points.length === 1 ? PAD_L + PLOT_W / 2 : PAD_L + (i * PLOT_W) / (points.length - 1));
  const ys = points.map(p => tickY(p.value));
  const coords = xs.map((x, i) => ({ x, y: ys[i] }));
  const baseY = PAD_T + PLOT_H;
  const multiYear = points[0].date.slice(0, 4) !== points[points.length - 1].date.slice(0, 4);
  const dateLabel = (d: string) => dayjs(d).format(multiYear ? "YY/M/D" : "M/D");
  const labelIdx = thinIndices(points.length);
  const last = points.length - 1;
  const barWidth = Math.min(24, (PLOT_W / points.length) * 0.6);
  const endDots = kind === "area" ? (points.length === 1 ? coords : [coords[last]]) : kind === "line" ? coords : [];
  return <div ref={container} className="relative min-w-0"
    onPointerLeave={() => { if (!selection?.pinned && !container.current?.contains(document.activeElement)) setSelection(null); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSelection(null); }}>
    <div className="mb-1 flex items-center justify-end gap-1" role="group" aria-label="图型">
      {KINDS.map(k => <button key={k.value} type="button" aria-pressed={kind === k.value}
        className={`min-h-6 rounded-full px-2 py-0.5 text-[11px] ${kind === k.value ? "bg-[var(--primary)] text-white" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`}
        onClick={() => { setKind(k.value); try { if (typeof localStorage !== "undefined") localStorage.setItem(`trend-chart-kind:${series.name}`, k.value); } catch { /* 私密模式等场景忽略 */ } }}>{k.label}</button>)}
    </div>
    <div className="max-w-full overflow-x-auto"><div className={taskbook ? "relative h-auto min-h-[120px] aspect-[10/3] md:aspect-auto md:h-[190px]" : "relative h-44"} style={{ minWidth: Math.max(280, points.length * (taskbook ? 44 : 60)) }}>
      <svg role="img" aria-label={`${series.name}变化，按日期保留每次测量`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
        {ticks.map(t => <line key={t} x1={PAD_L} x2={W - PAD_R} y1={tickY(t)} y2={tickY(t)} stroke="var(--border)" strokeWidth={1} />)}
        {kind === "area" && points.length > 1 && <>
          <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--primary)" stopOpacity={0.28} /><stop offset="100%" stopColor="var(--primary)" stopOpacity={0} /></linearGradient></defs>
          <path d={areaPath(coords, baseY)} fill={`url(#${gradientId})`} stroke="none" />
          <path d={smoothPath(coords)} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </>}
        {kind === "line" && points.length > 1 && <path d={linePath(coords)} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
        {kind === "bar" && coords.map((p, i) => <path key={i} d={barPath(p.x - barWidth / 2, p.y, baseY, barWidth)} fill="var(--primary)" />)}
        {endDots.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={4} fill="var(--primary)" stroke="var(--card)" strokeWidth={2} />)}
      </svg>
      {ticks.map(t => <span key={t} className="absolute -translate-y-1/2 text-right text-[11px] leading-none text-[var(--muted-foreground)]" style={{ left: 0, top: `${pct((tickY(t) / H) * 100)}%`, width: `${pct(((PAD_L - 8) / W) * 100)}%` }}>{formatTick(t)}</span>)}
      {labelIdx.map(i => <span key={i} className="absolute -translate-x-1/2 text-[11px] leading-none text-[var(--muted-foreground)]" style={{ left: `clamp(20px, ${pct((xs[i] / W) * 100)}%, calc(100% - 20px))`, bottom: 6 }}>{dateLabel(points[i].date)}</span>)}
      <span aria-hidden className={`absolute -translate-x-1/2 text-[11px] font-semibold leading-none text-[var(--foreground)] ${ys[last] / H < 0.25 ? "translate-y-[80%]" : "-translate-y-[180%]"}`} style={{ left: `clamp(24px, ${pct((xs[last] / W) * 100)}%, calc(100% - 24px))`, top: `${pct((ys[last] / H) * 100)}%` }}>{points[last].value}</span>
      {points.map((observation, index) => <button key={`${observation.source}:${observation.start}:${index}`} type="button"
        aria-label={`${observation.date} · ${series.name} · ${observation.value} ${series.unit} · 第 ${index + 1} 次`}
        aria-describedby={selection?.index === index ? tooltipId : undefined}
        style={{ left: `${pct((xs[index] / W) * 100)}%`, top: `${pct((ys[index] / H) * 100)}%` }}
        className="absolute h-11 w-11 -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
        onPointerEnter={() => setSelection({ index, pinned: false })}
        onFocus={() => setSelection({ index, pinned: false })}
        onClick={() => setSelection({ index, pinned: true })} />)}
    </div></div>
    {selection && <div ref={tooltip} id={tooltipId} role="tooltip" className={taskbook ? "fixed z-[60] max-h-[min(16rem,calc(100dvh-24px))] w-max max-w-[min(300px,calc(100vw-24px))] space-y-1 overflow-y-auto break-words rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2.5 text-xs shadow-lg" : `absolute inset-x-6 z-10 max-h-28 max-w-full space-y-1 overflow-y-auto break-words rounded-lg border border-[var(--border)] bg-[var(--card)] p-2 text-xs shadow-sm ${ys[selection.index] < H / 2 ? "bottom-0" : "top-0"}`}>
      <p>{points[selection.index].date} · {series.name}</p>
      <p>第 {selection.index + 1} 次 · {points[selection.index].value} {series.unit}</p>
      {points[selection.index].text && <p className="whitespace-pre-wrap">{points[selection.index].text}</p>}
    </div>}
  </div>;
}
