import type { JournalSeries } from "@/lib/goals/journal";

/** 序列末次测量值（按日期排序），供「上次 x」占位提示。 */
export function seriesLastValue(s: JournalSeries): string | undefined {
  const pts = [...s.points].sort((a, b) => a.date.localeCompare(b.date));
  return pts.length ? String(pts[pts.length - 1].value) : undefined;
}

/** 历史指标 chips:点击复用名称+单位(数值留空)。 */
export default function ReuseChips({ series, disabled, onPick }: { series: JournalSeries[]; disabled?: boolean; onPick: (s: JournalSeries) => void }) {
  if (!series.length) return null;
  return <div role="group" aria-label="复用历史指标" className="flex flex-wrap gap-1.5">
    {series.map((s, i) => <button key={`${s.name}:${s.unit}:${i}`} type="button" disabled={disabled}
      className="min-h-7 rounded-full border border-[var(--border)] px-2.5 py-0.5 text-xs text-[var(--muted-foreground)] disabled:opacity-50"
      onClick={() => onPick(s)}>{s.name}{s.unit ? ` · ${s.unit}` : ""}</button>)}
  </div>;
}
