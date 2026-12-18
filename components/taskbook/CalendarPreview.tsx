import type { SchedulablePlan } from "@/lib/plan-view";

/**
 * 颜色键 → 颜色。键是什么域的什么值，这里不知道也不关心——哈希一下就完事。
 * 没有键时给一个中性灰。
 */
export function markerColor(key?: string) {
  if (!key) return "#8e8b9e";
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 38% 42%)`;
}

/**
 * 颜色键从哪来，由调用方给：默认是 `plan.colorKey`；某个域的颜色另有出处
 * （Life 按目标分色，出处是 `goal.rel`）就在调用方传一个访问器。
 * **这个文件不认识 goal / project——它只拿到一个不透明字符串。**
 */
export type MarkerKey<T> = (plan: T) => string | undefined;
const colorKeyOf = <T extends SchedulablePlan>(plan: T): string | undefined => plan.colorKey;

export function CalendarSpans<T extends SchedulablePlan>({ plans, date, week = false, markerKey = colorKeyOf }: { plans: T[]; date: string; week?: boolean; markerKey?: MarkerKey<T> }) {
  const parents = new Set(plans.map(p => p.parentId));
  const spans = plans.filter(p => parents.has(p.id) && p.schedule.precision === "day" && p.schedule.start <= date && p.schedule.end >= date);
  if (week && !spans.length) return null;
  return <div data-span-lane aria-hidden="true" className={week ? "my-1 space-y-0.5" : "-mx-[3px] mt-px mb-[3px] min-h-[5px] space-y-0.5 md:-mx-[6px]"}>{spans.map(p => <div key={p.id} data-span-id={p.id} title={`${p.title} · 仅时间跨度`} className="h-[5px] rounded-sm opacity-40" style={{ background: markerColor(markerKey(p)) }} />)}</div>;
}

export function CalendarSpanLegend<T extends SchedulablePlan>({ plans, from, to, markerKey = colorKeyOf }: { plans: T[]; from: string; to: string; markerKey?: MarkerKey<T> }) {
  const parents = new Set(plans.map(p => p.parentId));
  return plans.filter(p => parents.has(p.id) && p.schedule.precision === "day" && p.schedule.start <= to && p.schedule.end >= from).map(p => p.schedule.precision === "day" && <p key={p.id} className="mt-2 flex items-center gap-2 text-[11px] text-[var(--muted-foreground)] [overflow-wrap:anywhere]">
    <span aria-hidden="true" className="h-[5px] w-5 shrink-0 rounded-sm opacity-40" style={{ background: markerColor(markerKey(p)) }} />
    {p.title} · {Number(p.schedule.start.slice(5, 7))}/{Number(p.schedule.start.slice(8))}–{Number(p.schedule.end.slice(5, 7))}/{Number(p.schedule.end.slice(8))} · 仅时间跨度
  </p>);
}

export default function CalendarPreview<T extends SchedulablePlan>({ plan, plans, date, week = false, busy = false, eventTime, onPickDate, markerKey = colorKeyOf }: {
  plan: T; plans: T[]; date: string; week?: boolean; busy?: boolean; eventTime?: string; onPickDate: (date: string) => void; markerKey?: MarkerKey<T>;
}) {
  const chain: T[] = [], seen = new Set([plan.id]);
  let parent = plans.find(p => p.id === plan.parentId);
  while (parent && !seen.has(parent.id)) { chain.unshift(parent); seen.add(parent.id); parent = plans.find(p => p.id === parent?.parentId); }
  const title = (plan.importedEvent && eventTime ? `${eventTime} ` : "") + plan.title;
  const label = title + (chain.length ? ` · 属于：${chain.map(p => p.title).join(" / ")}` : "");
  return <button type="button" data-plan-id={plan.id} title={label} aria-label={`查看 ${date}：${label}`} onClick={() => onPickDate(date)}
    draggable={!busy && !plan.importedEvent && plan.state === "todo" && plan.schedule.precision === "day"}
    onDragStart={event => { if (busy || plan.importedEvent) { event.preventDefault(); return; } event.dataTransfer.setData("application/x-taskbook-plan", plan.id); event.dataTransfer.effectAllowed = "move"; }}
    className={`flex w-full min-w-0 items-center border-0 text-left leading-[17px] ${week ? "min-h-[22px] gap-1 py-0.5 text-[11px]" : "h-[20px] min-h-[20px] gap-[3px] rounded-[3px] py-px text-[10px] md:text-[11px]"} ${plan.importedEvent ? "text-[#686477]" : plan.state === "done" ? "text-[var(--muted-foreground)] line-through" : ""}`}>
    <span aria-hidden="true" data-goal-marker={markerKey(plan) ?? ""} className="h-3 w-[3px] shrink-0 rounded" style={{ background: markerColor(markerKey(plan)) }} />
    <span className="min-w-0 flex-1 truncate">{title}</span>
    {week && chain.length > 0 && <span aria-hidden="true" className="max-w-[38%] truncate text-[10px] text-[var(--muted-foreground)]">{chain.at(-1)!.title}</span>}
  </button>;
}
