"use client";
import { useDeferredValue, useEffect, useState } from "react";
import useSWR from "swr";
import Link from "next/link";
import { X } from "lucide-react";
import type {
  Candidate,
  Region,
  TravelMutation,
  Visit,
} from "@/lib/travel/types";
import { defaultCountry, placeLabel, travelSummary } from "@/lib/travel/types";
import TravelMap from "./TravelMap";

type View = { visits: Visit[]; candidates: Candidate[] };
type Save = (input: Omit<TravelMutation, "operationId">) => Promise<boolean>;

async function fetcher(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("旅行足迹加载失败");
  return r.json();
}
export function useTravel(enabled = true) {
  return useSWR<View>(enabled ? "/api/travel" : null, fetcher, { refreshInterval: 15000 });
}

function Legend() {
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 flex gap-3 rounded-[7px] bg-white/95 px-2 py-1 text-[10px] text-[#6a6579]">
      <span className="flex items-center gap-1">
        <i className="inline-block h-2 w-2 rounded-[2px] border border-[#b9b3ca] bg-[#8C7CF0]" />
        去过
      </span>
      <span className="flex items-center gap-1">
        <i className="inline-block h-2 w-2 rounded-[2px] border border-[#b9b3ca] bg-white" />
        未标记
      </span>
    </div>
  );
}

/** 首页成就轮播里的旅行足迹卡:地图 + 最近去过 + 累计统计,整卡跳转成就墙。 */
export function TravelCard({ visits }: { visits: Visit[] }) {
  const { data: catalog } = useSWR<Region[]>("/travel/catalog.json", fetcher);
  const summary = travelSummary(visits);
  if (!summary.latest) return null;
  const latestRegion = catalog?.find((r) => r.id === summary.latest?.regionId);
  const name = latestRegion ? placeLabel(latestRegion) : "已到访地区";
  return (
    <Link
      href="/achievements#travel"
      className="flex w-full max-w-[258px] flex-col gap-2 rounded-[18px] border border-[var(--border)] bg-[var(--card)] p-2 text-left shadow-[0_4px_20px_rgba(140,124,240,0.06)]"
    >
      <div className="relative">
        <TravelMap
          visits={visits}
          country={defaultCountry(visits)}
          compact
        />
        <span className="pointer-events-none absolute top-2 left-3 text-[10px] text-[#837897]">
          我的旅行足迹
        </span>
        <span className="pointer-events-none absolute right-2.5 bottom-2 flex items-center gap-1 text-[9px] text-[#79699d]">
          <i className="inline-block h-[7px] w-[7px] rounded-[2px] bg-[#8C7CF0]" />
          已点亮
        </span>
      </div>
      <div className="grid min-w-0 grid-rows-[auto_25px] gap-[3px] leading-[1.35]">
        <div className="flex min-w-0 items-center justify-between gap-1 px-[3px]">
          <p className="min-w-0 truncate text-[13px] font-bold">
            最近去过 · {name}
          </p>
          {summary.latest.date && (
            <time
              dateTime={summary.latest.date}
              className="shrink-0 text-[10px] text-[var(--muted-foreground)]"
            >
              {summary.latest.date.slice(5)}
            </time>
          )}
        </div>
        <p className="flex items-baseline gap-1 truncate px-[3px] text-[11px] text-[var(--muted-foreground)]">
          <strong className="text-[19px] leading-[1.3] font-bold text-[var(--primary-strong)]">
            {summary.regions}
          </strong>
          省级地区
          <span className="mx-1.5 text-[#e1dbea]">/</span>
          <strong className="text-[19px] leading-[1.3] font-bold text-[var(--primary-strong)]">
            {summary.countries}
          </strong>
          国家
        </p>
      </div>
    </Link>
  );
}

function DialogShell({
  onClose,
  wide = false,
  labelledBy,
  children,
}: {
  onClose: () => void;
  wide?: boolean;
  labelledBy: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className={
          wide
            ? "flex h-[100dvh] w-full max-w-[1240px] flex-col overflow-hidden bg-[var(--card)] sm:h-auto sm:max-h-[92dvh] sm:rounded-[22px] sm:border sm:border-[var(--border)] sm:shadow-[0_30px_100px_rgba(32,29,57,0.25)]"
            : "max-h-[85vh] w-full max-w-[460px] overflow-y-auto rounded-t-[20px] bg-[var(--card)] p-5 sm:rounded-[20px]"
        }
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

function ResultRow({ region, onPick }: { region: Region; onPick: () => void }) {
  return (
    <button
      type="button"
      className="block w-full border-b border-[var(--border)] py-2 text-left text-xs"
      onClick={onPick}
    >
      {region.name} · {region.english} · {region.countryName} ({region.country})
    </button>
  );
}

/** 记录去过 / 候选改选 共用的表单弹窗。 */
function RecordDialog({
  editing,
  initialRegion,
  busy,
  onSave,
  onClose,
}: {
  editing: Candidate | null;
  initialRegion?: Region | null;
  busy: boolean;
  onSave: Save;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initialRegion?.name ?? "");
  const deferred = useDeferredValue(query);
  const { data: results } = useSWR<{ regions: Region[]; suggestions?: Region[] }>(
    deferred.trim() ? `/api/travel?q=${encodeURIComponent(deferred)}` : null,
    fetcher,
  );
  const suggestions = results?.suggestions ?? [];
  const [selected, setSelected] = useState<Region | null>(
    initialRegion ?? null,
  );
  const [date, setDate] = useState(editing?.date ?? "");
  const [note, setNote] = useState(editing?.evidence ?? "");
  const [message, setMessage] = useState("");
  return (
    <DialogShell onClose={onClose} labelledBy="recordTitle">
      <div className="mb-4 flex items-center justify-between">
        <h2 id="recordTitle" className="text-base font-bold">
          {editing ? "确认识别足迹" : "记录去过"}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭"
          className="rounded-full bg-[var(--muted)] p-2"
        >
          <X size={16} />
        </button>
      </div>
      <label className="mb-3 block">
        <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
          搜索省/州名称(不支持任意城市)
        </span>
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(null);
          }}
          placeholder="浙江 / California / Ontario"
          className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]"
        />
      </label>
      {!selected && (
        <>
          {results?.regions.map((r) => (
            <ResultRow
              key={r.id}
              region={r}
              onPick={() => {
                setSelected(r);
                setQuery(r.name);
              }}
            />
          ))}
          {suggestions.length > 0 && (
            <>
              <p className="mt-3 mb-1 text-xs font-semibold text-[var(--muted-foreground)]">
                {results?.regions.length ? "还可能是" : "没有完全匹配，相近的地区"}
              </p>
              {suggestions.map((r) => (
                <ResultRow
                  key={r.id}
                  region={r}
                  onPick={() => {
                    setSelected(r);
                    setQuery(r.name);
                  }}
                />
              ))}
            </>
          )}
          {deferred.trim() && !results?.regions.length && !suggestions.length && (
            <p className="mb-3 text-xs text-[var(--muted-foreground)]">
              目录暂无匹配，请尝试省/州英文名。只收录到省/州级，城市暂不支持，也不能用国家代替。
            </p>
          )}
        </>
      )}
      {selected && (
        <p className="mb-3 text-xs">
          已选择:{selected.name} · {selected.countryName}
        </p>
      )}
      <label className="mb-3 block">
        <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
          到访日期(可留空)
        </span>
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]"
        />
      </label>
      <label className="mb-3 block">
        <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
          回忆(可选)
        </span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          className="w-full resize-none rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]"
        />
      </label>
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!selected || busy}
          className="rounded-full bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
          onClick={async () => {
            const ok = await onSave({
              action: editing ? "confirm" : "add",
              ...(editing ? { id: editing.id } : {}),
              regionId: selected!.id,
              date,
              note,
            });
            if (ok) onClose();
            else setMessage("保存失败，请重试");
          }}
        >
          {busy ? "保存中" : "保存足迹"}
        </button>
        <p role="status" className="text-xs text-[var(--muted-foreground)]">
          {message}
        </p>
      </div>
    </DialogShell>
  );
}

/** 展开地图弹窗:左侧可交互大地图,右侧地区回忆。 */
function ExpandedDialog({
  visits,
  catalog,
  country,
  onCountry,
  memory,
  onMemory,
  busy,
  onSave,
  onClose,
}: {
  visits: Visit[];
  catalog: Region[];
  country: string;
  onCountry: (c: string) => void;
  memory: string;
  onMemory: (id: string) => void;
  busy: boolean;
  onSave: Save;
  onClose: () => void;
}) {
  const byId = new Map(catalog.map((r) => [r.id, r]));
  const countries = [...new Set(visits.map((v) => v.country))].sort();
  const countryName = (c: string) =>
    catalog.find((r) => r.country === c)?.countryName ?? c;
  return (
    <DialogShell onClose={onClose} wide labelledBy="expandedTitle">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
        <div>
          <h2 id="expandedTitle" className="text-base font-bold">
            旅行足迹
          </h2>
          <p className="text-xs text-[var(--muted-foreground)]">
            一片地方，一段回忆
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭地图"
          className="rounded-full bg-[var(--muted)] p-2"
        >
          <X size={16} />
        </button>
      </div>
      <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_290px] md:overflow-hidden">
        <div className="flex min-h-0 flex-col">
          <div className="flex flex-wrap gap-1 px-4 pt-3 pb-2">
            {countries.length > 0 && (
              <TabButton
                pressed={country === ""}
                onClick={() => onCountry("")}
                label="世界"
              />
            )}
            {countries.map((c) => (
              <TabButton
                key={c}
                pressed={country === c}
                onClick={() => onCountry(c)}
                label={countryName(c)}
              />
            ))}
          </div>
          <div className="relative h-[40dvh] min-h-[240px] md:h-auto md:min-h-[300px] md:flex-1">
            <TravelMap
              visits={visits}
              country={country}
              interactive
              onRegion={(id) => {
                if (visits.some((v) => v.regionId === id)) onMemory(id);
              }}
            />
            <Legend />
          </div>
          <p className="px-4 py-2.5 text-[10px] text-[var(--muted-foreground)]">
            拖动平移 · 点击省州查看回忆 · 紫色为已去过的省/州，不代表走遍全境
          </p>
        </div>
        <aside className="border-t border-[var(--border)] p-5 md:max-h-none md:overflow-y-auto md:border-t-0 md:border-l">
          <label className="block text-xs text-[var(--muted-foreground)]">
            地区回忆
            <select
              aria-label="选择地区回忆"
              value={memory}
              onChange={(e) => onMemory(e.target.value)}
              className="mt-2 mb-4 w-full rounded-[9px] border border-[var(--border)] bg-[var(--muted)] p-2.5 text-xs"
            >
              <option value="">选择已到访省/州</option>
              {[...new Set(visits.map((v) => v.regionId))].map((id) => (
                <option key={id} value={id}>
                  {byId.get(id)?.name ?? id} · {byId.get(id)?.countryName}
                </option>
              ))}
            </select>
          </label>
          {visits
            .filter((v) => v.regionId === memory)
            .map((v) => (
              <article
                key={v.id}
                className="mt-3 border-t border-[var(--border)] pt-3 text-xs"
              >
                <p>{v.date || "日期未记录"}</p>
                <p className="mt-1 whitespace-pre-wrap">
                  {v.note || "留下了一段足迹"}
                </p>
                {v.source && (
                  <p className="mt-1 text-[10px] text-[var(--muted-foreground)]">
                    确认时的事件记忆已独立保存；来源可能已修改或删除。
                  </p>
                )}
                <button
                  type="button"
                  disabled={busy}
                  className="mt-2 text-red-600"
                  onClick={() => onSave({ action: "delete", id: v.id })}
                >
                  撤销这次到访
                </button>
              </article>
            ))}
        </aside>
      </div>
    </DialogShell>
  );
}

function TabButton({
  pressed,
  onClick,
  label,
}: {
  pressed: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`rounded-full px-3 py-1 text-xs font-semibold ${
        pressed
          ? "bg-[var(--violet-soft)] text-[var(--primary-strong)]"
          : "text-[var(--muted-foreground)]"
      }`}
    >
      {label}
    </button>
  );
}

export default function TravelPanel() {
  const { data, error, mutate } = useTravel();
  const { data: catalog = [] } = useSWR<Region[]>(
    "/travel/catalog.json",
    fetcher,
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [recordOpen, setRecordOpen] = useState(false);
  const [editing, setEditing] = useState<Candidate | null>(null);
  const [preselected, setPreselected] = useState<Region | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [memory, setMemory] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<{ key: string; id: string } | null>(null);
  const visits = data?.visits ?? [];
  const summary = travelSummary(visits);
  const byId = new Map(catalog.map((r) => [r.id, r]));
  const visitedCountries = [...new Set(visits.map((v) => v.country))].sort();
  // picked 三态:null 跟随数据、"" 世界地图、其他国家码。第二项兜住
  // 「选了某国又撤掉它最后一次到访」——否则会停在一个没有 tab 的空国家视图里。
  const auto = defaultCountry(visits);
  const country =
    picked === null || (picked !== "" && !visitedCountries.includes(picked))
      ? auto
      : picked;
  const countryName = (c: string) =>
    catalog.find((r) => r.country === c)?.countryName ?? c;
  const latestRegion = catalog.find((r) => r.id === summary.latest?.regionId);
  const latestName = latestRegion ? placeLabel(latestRegion) : "";

  async function save(input: Omit<TravelMutation, "operationId">) {
    const key = JSON.stringify(input),
      operationId = retry?.key === key ? retry.id : crypto.randomUUID();
    setRetry({ key, id: operationId });
    setBusy(true);
    try {
      const response = await fetch("/api/travel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, operationId }),
      });
      const next = await response.json();
      if (!response.ok) throw new Error(next.error ?? "保存失败");
      await mutate(next, false);
      setRetry(null);
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="travel"
      className="mb-6 scroll-mt-6 overflow-hidden rounded-[20px] border border-[var(--border)] bg-[var(--card)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-2">
        <div>
          <h2 className="font-bold">旅行足迹</h2>
          <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
            走过的地方，慢慢变成自己的世界
          </p>
        </div>
        <button
          type="button"
          className="rounded-full px-3 py-2 text-xs font-semibold text-[var(--primary-strong)]"
          onClick={() => {
            setEditing(null);
            setPreselected(null);
            setRecordOpen(true);
          }}
        >
          + 记录去过
        </button>
      </div>
      <div className="flex flex-wrap gap-1 px-4 pb-2">
        {visitedCountries.length > 0 && (
          <TabButton
            pressed={country === ""}
            onClick={() => setPicked("")}
            label="世界"
          />
        )}
        {visitedCountries.map((c) => (
          <TabButton
            key={c}
            pressed={country === c}
            onClick={() => setPicked(c)}
            label={countryName(c)}
          />
        ))}
      </div>
      {error && (
        <p role="alert" className="px-5 pb-2 text-sm">
          足迹加载失败，请刷新重试。
        </p>
      )}
      <div
        className={`relative ${country ? "h-[180px] sm:h-[220px]" : "h-[200px] sm:h-[260px]"}`}
      >
        <TravelMap
          visits={visits}
          country={country}
          interactive
          onRegion={(id) => {
            if (visits.some((v) => v.regionId === id)) {
              setMemory(id);
              setExpanded(true);
            } else {
              setEditing(null);
              setPreselected(byId.get(id) ?? null);
              setRecordOpen(true);
            }
          }}
        />
        <span className="pointer-events-none absolute top-3 left-5 text-[10px] text-[#777387]">
          累计足迹 · 不随下方成就筛选改变
        </span>
        <Legend />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 py-2.5">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[11px] text-[var(--muted-foreground)]">
          <span>累计足迹</span>
          <span>
            <strong className="mr-1 text-xl leading-none text-[var(--primary-strong)]">
              {summary.regions}
            </strong>
            个省 / 州
          </span>
          <span>
            <strong className="mr-1 text-xl leading-none text-[var(--primary-strong)]">
              {summary.countries}
            </strong>
            个国家
          </span>
          <span className="text-[11px] text-[var(--muted-foreground)]">
            {summary.latest
              ? `最近去过 · ${latestName}${summary.latest.date ? ` · ${summary.latest.date}` : ""}`
              : "还没有足迹，点右上角记录第一处"}
          </span>
        </div>
        <button
          type="button"
          className="rounded-full px-3 py-2 text-xs font-semibold text-[var(--primary-strong)]"
          onClick={() => setExpanded(true)}
        >
          展开地图 ↗
        </button>
      </div>
      {data?.candidates.map((c) => (
        <div
          key={c.id}
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--border)] bg-[#faf9ff] px-5 py-2.5 text-xs"
        >
          <div className="min-w-[210px] flex-1">
            <strong>
              事件中发现新足迹:{byId.get(c.regionId)?.name} ·{" "}
              {byId.get(c.regionId)?.countryName}
            </strong>
            <p className="mt-0.5 text-[var(--muted-foreground)]">
              依据:{c.evidence}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            className="font-semibold text-[var(--primary-strong)]"
            onClick={() => save({ action: "confirm", id: c.id })}
          >
            确认点亮
          </button>
          <button
            type="button"
            disabled={busy}
            className="font-semibold text-[var(--primary-strong)]"
            onClick={() => {
              setEditing(c);
              setPreselected(null);
              setRecordOpen(true);
            }}
          >
            改选
          </button>
          <button
            type="button"
            disabled={busy}
            className="text-[var(--muted-foreground)]"
            onClick={() => save({ action: "ignore", id: c.id })}
          >
            忽略
          </button>
        </div>
      ))}
      {recordOpen && (
        <RecordDialog
          key={editing?.id ?? preselected?.id ?? "new"}
          editing={editing}
          initialRegion={preselected}
          busy={busy}
          onSave={save}
          onClose={() => setRecordOpen(false)}
        />
      )}
      {expanded && (
        <ExpandedDialog
          visits={visits}
          catalog={catalog}
          country={country}
          onCountry={setPicked}
          memory={memory}
          onMemory={setMemory}
          busy={busy}
          onSave={save}
          onClose={() => setExpanded(false)}
        />
      )}
    </section>
  );
}
