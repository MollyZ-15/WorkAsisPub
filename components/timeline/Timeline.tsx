"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import dayjs from "dayjs";
import useSWR from "swr";
import { ArrowUpRight, Ellipsis } from "lucide-react";
import DocumentContextMenu, { type DocumentMenuTarget } from "@/components/DocumentContextMenu";
import { CollectionSearch } from "@/components/ui/CollectionHeader";
import DiaryArchive from "@/components/diary/DiaryArchive";
import ReviewEditor from "@/components/review/ReviewEditor";
import WeekEvents from "./WeekEvents";
import MusingEditor from "./MusingEditor";
import InlineNameInput from "./InlineNameInput";
import { fullWeekForFragment, relForReviewId, reviewPeriodId, reviewWeekDates, reviewWeekId } from "@/lib/review/period";
import { compareArchiveEntries, displayArchiveMonth } from "./archive-sort";
import { buildMusingTree, type MusingTreeNode } from "./musing-tree";
import { taskbookDayHref } from "@/lib/taskbook/context";
import { modeFromPathname, modePath } from "@/lib/mode";
import { editorUrl, openIgnis } from "@/lib/work/learning/editor";
import { obsidianUriForVault, type ObsidianVaultName } from "@/lib/settings/obsidian-uri";
import PerformanceWorkspace from "@/components/work/PerformanceWorkspace";
import type { WritingMode } from "@/lib/performance/schema";
import type { WritingDocument } from "@/lib/performance/history";
import type { EditorControl } from "./EditorBridge";

/** 日记文件的 vault 相对路径(与 lib/vault/daily.ts 的 dailyRel 同规则;lib/vault/daily 是服务端模块,客户端不能直接引)。 */
function diaryRel(date: string): string {
  return `Daily/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`;
}

type RecordKey = { kind: Kind; id: string; edit?: boolean };
type Kind = "diary" | "week" | "month" | "year" | "musing" | WritingMode;
const isWritingKind = (kind: Kind): kind is WritingMode => kind === "performance" || kind === "award";
const labels = {
  diary: "日记",
  week: "周复盘",
  month: "月复盘",
  year: "年复盘",
  musing: "随想",
  performance: "绩效", award: "获奖",
};
const button =
  "rounded-full bg-[var(--muted)] px-4 py-2 text-xs font-semibold disabled:opacity-40";
const workFilters: [string,string][] = [["all","全部"],["review","复盘"],["performance","绩效"],["award","获奖"]];
const lifeFilters: [string, string][] = [
  ["all", "全部"],
  ["diary", "日记"],
  ["review", "复盘"],
  ["musing", "随想"],
];
const fetcher = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error("历史加载失败，请刷新重试。");
  return response.json();
};

/** 随想树的右键菜单:dir 是新建落点(空 = Notes 根);file 存在表示右键的是文章。 */
type MusingMenu = { dir: string; file?: string; x: number; y: number; trigger?: HTMLElement };
type MusingCreation = { kind: "note" | "folder"; dir: string };
function period(kind: Exclude<Kind, "musing" | WritingMode>, date: string): RecordKey {
  return {
    kind,
    id: kind === "diary" ? date : reviewPeriodId(kind, date),
  };
}
function anchor(record: RecordKey) {
  if (record.kind === "musing" || isWritingKind(record.kind)) return null;
  return record.kind === "week"
    ? reviewWeekDates(record.id)[0]
    : record.kind === "year"
      ? `${record.id}-01-01`
      : record.kind === "month"
        ? `${record.id}-01`
        : record.id;
}
function title(record: RecordKey) {
  if (isWritingKind(record.kind)) return record.id.startsWith("draft:") ? `新建${record.kind === "performance" ? "绩效" : "报奖"}` : record.id.split("/").at(-1)!.replace(/\.(md|txt)$/i, "");
  if (record.kind === "musing") return record.id.split("/").at(-1)!.replace(/\.md$/, "");
  if (record.kind === "week") {
    const days = reviewWeekDates(record.id);
    return `${dayjs(days[0]).format("YYYY.MM.DD")}–${dayjs(days.at(-1)).format(days[0].slice(0, 4) === days.at(-1)!.slice(0, 4) ? "MM.DD" : "YYYY.MM.DD")}`;
  }
  return dayjs(anchor(record)!).format(
    record.kind === "year"
      ? "YYYY年"
      : record.kind === "month"
        ? "YYYY年 M月"
         : "YYYY.MM.DD",
  );
}

export default function Timeline({
  initialDate,
  initialId,
  initialNote,
  initialWriting,
  initialEdit = false,
}: {
  initialDate: string;
  initialId?: string;
  /** 随想的 vault 相对路径(Notes/...),仅生活域。 */
  initialNote?: string;
  initialWriting?: WritingMode;
  initialEdit?: boolean;
}) {
  /** 本组件同时服务 /timeline 与 /work/timeline:work 域只有复盘,没有日记(work-life-parity D3)。 */
  const mode = modeFromPathname(usePathname());
  const isWork = mode === "work";
  const [selected, setSelected] = useState<RecordKey>(() =>
    initialWriting && isWork ? { kind: initialWriting, id: "draft:0" } : initialNote && !isWork
      ? { kind: "musing", id: initialNote, edit: initialEdit }
      : initialId
        ? {
            kind: initialId.includes("-W")
              ? ("week" as const)
              : initialId.length === 4
                ? ("year" as const)
                : ("month" as const),
            id: initialId,
            edit: initialEdit,
          }
        : isWork
          ? { kind: "week" as const, id: reviewWeekId(initialDate), edit: initialEdit }
          : { kind: "diary" as const, id: initialDate, edit: initialEdit },
  );
  const completeWeek = selected.kind === "week" ? fullWeekForFragment(selected.id) : null;
  const selectedArchiveMonth = isWritingKind(selected.kind) || selected.kind === "musing" ? initialDate.slice(0,7) : displayArchiveMonth(selected.kind, selected.id);
  const typeFilters = isWork ? workFilters : lifeFilters;
  const [focusWriting,setFocusWriting] = useState(false);
  const writingSerial = useRef(0);
  const writing = useSWR<{documents:WritingDocument[]}>(isWork ? "/api/work/performance?history=1" : null, fetcher);
  const [documentMenu, setDocumentMenu] = useState<DocumentMenuTarget | null>(null);
  const [filter, setFilter] = useState("all");
  const showMusings = !isWork && filter === "musing";
  const [archiveQuery, setArchiveQuery] = useState("");
  const archiveKeyword = archiveQuery.trim().toLocaleLowerCase();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const archiveToggle = useRef<HTMLButtonElement>(null);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const control = useRef<EditorControl | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [musingActionsTarget, setMusingActionsTarget] = useState<HTMLDivElement | null>(null);
  const diary = useSWR<{ items: { date: string; excerpt: string }[]; ignisUrl?: string | null }>(
    isWork ? null : "/api/diary",
    fetcher,
  );
  const musings = useSWR<{
    items: { rel: string; topic: string; title: string; excerpt: string; mtime: number }[];
    dirs: string[];
    ignisUrl: string | null;
  }>(isWork ? null : "/api/musings", fetcher);
  const [musingMenu, setMusingMenu] = useState<MusingMenu | null>(null);
  const [musingCreation, setMusingCreation] = useState<MusingCreation | null>(null);
  const [musingError, setMusingError] = useState<string | null>(null);
  const creatingMusing = useRef(false);
  const [openingMusing, setOpeningMusing] = useState(false);

  /** 点击其他位置或按 Esc 时关掉随想右键菜单。 */
  const musingMenuElement = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!musingMenu) return;
    if (musingMenu.trigger) musingMenuElement.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const close = () => setMusingMenu(null);
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        musingMenu.trigger?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", key);
    };
  }, [musingMenu]);
  const reviews = useSWR<{
    items: { id: string; kind: "week" | "month" | "year"; excerpt: string }[];
    ignisUrl: string | null;
  }>(`/api/review/history?domain=${mode}`, fetcher);
  const vaultName = useSWR<ObsidianVaultName>("/api/vault-name", fetcher);
  const ignis = isWork
    ? (reviews.data?.ignisUrl ?? null)
    : (diary.data?.ignisUrl ?? musings.data?.ignisUrl ?? reviews.data?.ignisUrl ?? null);

  const select = (next: RecordKey) => {
    const date = anchor(next);
    if (next.kind !== "musing" && !isWritingKind(next.kind) && (!date || date < "1900-01-01" || date > "2100-12-31")) return;
    if (busy || control.current?.busy || creatingMusing.current) return;
    if (next.kind === selected.kind && next.id === selected.id) {
      if (next.edit) control.current?.startEdit();
      setArchiveOpen(false);
      if (archiveToggle.current?.getClientRects().length && archiveOpen) archiveToggle.current.focus();
      return;
    }
    if (control.current && !control.current.canLeave()) return;
    setArchiveOpen(false);
    if (archiveToggle.current?.getClientRects().length && archiveOpen) archiveToggle.current.focus();
    setDateOpen(false);
    setFocusWriting(false);
    if (!isWritingKind(next.kind) && next.kind !== "musing") {
      const month = displayArchiveMonth(next.kind, next.id);
      setFolds(old => ({ ...old, [month.slice(0, 4)]: true, [month]: true }));
    }
    setSelected(next);
  };

  useEffect(() => {
    const navigation = (window as Window & { navigation?: EventTarget })
      .navigation;
    let currentUrl = location.href;
    const navigate = (event: Event) => {
      const traversal = event as Event & { navigationType?: string };
      if (
        traversal.navigationType === "traverse" &&
        event.cancelable &&
        control.current &&
        !control.current.canLeave()
      )
        event.preventDefault();
    };
    const popstate = (event: PopStateEvent) => {
      if (!navigation && control.current && !control.current.canLeave()) {
        event.stopImmediatePropagation();
        history.pushState(history.state, "", currentUrl);
      } else currentUrl = location.href;
    };
    const unload = (event: BeforeUnloadEvent) => {
      if (control.current?.busy || control.current?.isDirty()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    // Capture app links before Next handles them, including same-route reselects.
    const click = (event: MouseEvent) => {
      const link = (event.target as Element).closest?.(
        "a[href]",
      ) as HTMLAnchorElement | null;
      if (
        !link ||
        link.target === "_blank" ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      if (
        link.origin !== location.origin ||
        (link.hash &&
          link.pathname === location.pathname &&
          link.search === location.search)
      )
        return;
      if (control.current && !control.current.canLeave()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", unload);
    navigation?.addEventListener("navigate", navigate);
    window.addEventListener("popstate", popstate, true);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      navigation?.removeEventListener("navigate", navigate);
      window.removeEventListener("popstate", popstate, true);
      document.removeEventListener("click", click, true);
    };
  }, []);

  const items = [
    ...(diary.data?.items ?? []).map((item) => ({
      kind: "diary" as const,
      id: item.date,
      excerpt: item.excerpt,
    })),
    ...(reviews.data?.items ?? []),
  ]
    .filter(
      (item) =>
        filter === "all" ||
        (filter === "diary"
          ? item.kind === "diary"
          : filter === "review"
            ? item.kind !== "diary"
            : false),
    )
    .filter(item => !archiveKeyword || [item.id, title(item), item.excerpt].some(value => value.toLocaleLowerCase().includes(archiveKeyword)))
    .sort(compareArchiveEntries);
  const writingItems = (writing.data?.documents ?? []).filter(item => (filter === "all" || filter === item.mode) && (!archiveKeyword || [item.title,item.folder,item.excerpt].some(value=>value.toLocaleLowerCase().includes(archiveKeyword))));
  const musingItems = (musings.data?.items ?? []).filter(item => !archiveKeyword ||
    [item.title, item.excerpt, item.topic].some(value => value.toLocaleLowerCase().includes(archiveKeyword)));
  const entry = (item: (typeof items)[number]) => (
    <button
      key={`${item.kind}:${item.id}`}
      type="button"
      disabled={busy}
      aria-current={
        selected.kind === item.kind && selected.id === item.id
          ? "true"
          : undefined
      }
      onContextMenu={event => openDocumentMenu(event, item)}
      onClick={() => select(item)}
      className="mt-2 block w-full rounded-[10px] border border-[var(--border)] px-3 py-2 text-left aria-[current=true]:border-[var(--primary)] aria-[current=true]:bg-[var(--muted)] disabled:opacity-40"
    >
      <span className="block text-xs font-semibold">
        {item.kind === "diary" ? item.id : title(item)} · {labels[item.kind]}
      </span>
      <span className="block truncate text-[11px] text-[var(--muted-foreground)]">
        {item.excerpt}
      </span>
    </button>
  );
  const today = () => dayjs().format("YYYY-MM-DD");
  const shortcut = (kind: "diary"|"week"|"month"|"year") =>
    select({ ...period(kind as "diary" | "week" | "month" | "year", today()), edit: true });
  const newWriting = (kind: WritingMode) => select({kind,id:`draft:${++writingSerial.current}`});
  const newMusing = () => {
    if (busy || control.current?.busy) return;
    setFilter("musing"); setArchiveOpen(true); setMusingCreation({kind:"note",dir:""});
  };
  const renderWritingFolder = (docs: WritingDocument[], folder=""): React.ReactNode => {
    const direct = docs.filter(d=>d.folder===folder);
    const childNames = [...new Set(docs.filter(d=>d.folder.startsWith(folder ? folder+"/" : "") && d.folder!==folder).map(d=>d.folder.slice(folder ? folder.length+1 : 0).split("/")[0]))];
    return <>{direct.map(d=><button key={d.rel} type="button" disabled={busy} onClick={()=>select({kind:d.mode,id:d.rel})} onContextMenu={event=>openDocumentMenu(event,{kind:d.mode,id:d.rel})} aria-current={selected.id===d.rel?"true":undefined} className="mt-1 block w-full break-words rounded-lg border border-[var(--border)] px-3 py-2 text-left text-xs aria-[current=true]:border-[var(--primary)] aria-[current=true]:bg-[var(--muted)] disabled:opacity-40">{d.title}</button>)}{childNames.map(name=>{const child=folder?folder+"/"+name:name; return <details key={child} open className="ml-2 mt-2"><summary className="cursor-pointer break-words text-xs font-semibold text-[var(--muted-foreground)]">{name}</summary>{renderWritingFolder(docs,child)}</details>})}</>;
  };
  const externalVaultUrl = ignis
    ? editorUrl(ignis)
    : obsidianUriForVault(vaultName.data);
  const musingOpenUrl = (menu: MusingMenu): string | null => {
    const rel = menu.file ?? `Personal/Notes${menu.dir ? `/${menu.dir}` : ""}`;
    if (ignis) return editorUrl(ignis, rel);
    return obsidianUriForVault(vaultName.data, rel);
  };
  const recordRel = (record: RecordKey) => record.kind === "musing" || isWritingKind(record.kind) ? record.id : record.kind === "diary" ? diaryRel(record.id) : relForReviewId(record.id, mode);
  const openDocumentMenu = (event: React.MouseEvent, record: RecordKey) => {
    if (record.id.startsWith("draft:")) return;
    event.preventDefault(); event.stopPropagation();
    setMusingMenu(null);
    setDocumentMenu({ x: event.clientX, y: event.clientY, directory: "", file: recordRel(record) });
  };
  const savedDocument = (rel?: string) => !!rel && (
    (diary.data?.items ?? []).some(item => diaryRel(item.date) === rel)
    || (reviews.data?.items ?? []).some(item => relForReviewId(item.id, mode) === rel)
    || (musings.data?.items ?? []).some(item => item.rel === rel)
    || (writing.data?.documents ?? []).some(item=>item.rel===rel)
  );
  const documentUrl = (rel?: string) => !savedDocument(rel) ? null : ignis ? editorUrl(ignis, rel)
    : obsidianUriForVault(vaultName.data, rel);
  const shift = (direction: -1 | 1) => {
    if (selected.kind === "musing" || isWritingKind(selected.kind)) return;
    const date =
      selected.kind === "week"
        ? dayjs(
            direction < 0
              ? reviewWeekDates(completeWeek ?? selected.id)[0]
              : reviewWeekDates(completeWeek ?? selected.id).at(-1),
          ).add(direction, "day")
        : dayjs(anchor(selected)!).add(
            direction,
            selected.kind === "diary" ? "day" : (selected.kind as "month" | "year"),
          );
    select(period(selected.kind as "diary" | "week" | "month" | "year", date.format("YYYY-MM-DD")));
  };

  const openMusingMenu = (event: React.MouseEvent<HTMLElement>, dir: string, file?: string) => {
    event.preventDefault();
    event.stopPropagation();
    setDocumentMenu(null);
    setMusingCreation(null);
    const trigger = event.type === "click" ? event.currentTarget : undefined;
    const rect = trigger?.getBoundingClientRect();
    setMusingMenu({ dir, file, x: rect?.left ?? event.clientX, y: rect?.bottom ?? event.clientY, trigger });
  };

  /** 就地命名确认:rel 相对 Notes(note 含 .md;folder 不含),交给服务端落盘。 */
  const submitMusingCreation = async (rel: string) => {
    if (!musingCreation || creatingMusing.current) return;
    const isNote = musingCreation.kind === "note";
    if (isNote && (control.current?.busy || (control.current && !control.current.canLeave()))) {
      throw new Error("当前文档的修改仍保留。保存或取消修改后可重试。");
    }
    creatingMusing.current = true;
    if (isNote) setOpeningMusing(true);
    setMusingError(null);
    const body =
      isNote
        ? {
            topic: rel.split("/").slice(0, -1).join("/"),
            title: rel.split("/").at(-1)!,
          }
        : { dir: rel };
    try {
      const response = await fetch("/api/musings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error ?? `新建失败: ${response.status}`);
      setMusingCreation(null);
      if (isNote) {
        setArchiveOpen(false);
        setDateOpen(false);
        setSelected({ kind: "musing", id: payload.rel, edit: true });
      }
      void musings.mutate();
    } catch (reason) {
      setMusingError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    } finally {
      creatingMusing.current = false;
      if (isNote) setOpeningMusing(false);
    }
  };

  /** 随想目录树的递归渲染:目录可折叠,文件只显示标题,新的在前。 */
  const renderMusingNode = (node: MusingTreeNode, depth: number): React.ReactNode => {
    const fileButton = (item: (typeof node.files)[number]) => (
      <button
        key={item.rel}
        type="button"
        disabled={busy}
        aria-current={
          selected.kind === "musing" && selected.id === item.rel
            ? "true"
            : undefined
        }
        onClick={() => select({ kind: "musing", id: item.rel })}
        onContextMenu={(event) => openMusingMenu(event, node.path, item.rel)}
        className="block w-full truncate rounded-md px-2 py-1 text-left text-xs aria-[current=true]:bg-[var(--muted)] aria-[current=true]:font-semibold aria-[current=true]:text-[var(--primary)] disabled:opacity-40"
      >
        {item.title}
      </button>
    );
    const creationRow = musingCreation && musingCreation.dir === node.path && (
      <InlineNameInput
        target={node.path}
        busy={busy}
        onSubmit={submitMusingCreation}
        onCancel={() => setMusingCreation(null)}
      />
    );
    const inner = (
      <>
        {creationRow}
        {node.files.map(fileButton)}
        {node.children.map((child) => renderMusingNode(child, depth + 1))}
      </>
    );
    if (node.path === "") return <div key="(root)">{inner}</div>;
    return (
      <div
        key={node.path}
        className="relative mb-0.5"
        style={{ marginLeft: (depth - 1) * 12 }}
      >
        <details open>
          <summary
            className="min-h-7 cursor-pointer break-words rounded-md py-1 pl-1 pr-9 text-xs font-bold text-[var(--muted-foreground)]"
            onContextMenu={(event) => openMusingMenu(event, node.path)}
          >
            {node.name}
          </summary>
          <div style={{ marginLeft: 12 }}>{inner}</div>
        </details>
        <button
          type="button"
          aria-label={`${node.name}目录操作`}
          aria-haspopup="menu"
          className="absolute right-0 top-0 grid size-7 place-items-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
          onClick={(event) => openMusingMenu(event, node.path)}
        >
          <Ellipsis size={16} aria-hidden="true" />
        </button>
      </div>
    );
  };

  return (
    // Match the main shell's desktop top/bottom padding (1.75rem + 2rem).
    <div className="flex min-h-0 w-full flex-col h-[calc(100dvh-7.5rem)] md:h-[calc(100dvh-3.75rem)]">
      {!focusWriting && <header className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 md:mb-4 md:gap-3">
        <div>
          <h1 className="text-[22px] font-extrabold">时光轴</h1>
          <p className="mt-2 hidden text-xs text-[var(--muted-foreground)] md:block">
            {isWork ? "复盘工作历程，沉淀绩效与获奖。" : "写下今天，也回望走过的日子。"}
          </p>
        </div>
        <div className="flex items-center gap-1 md:gap-2">
          {!isWork && (
          <button
            type="button"
            disabled={busy}
            className={`${button} !bg-[var(--primary)] text-white`}
            onClick={() => shortcut("diary")}
          >
            ＋ 日记
          </button>
          )}
          <details
            className="relative"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget))
                event.currentTarget.open = false;
            }}
            onClick={(event) => {
              if ((event.target as Element).closest("button"))
                event.currentTarget.open = false;
            }}
          >
            <summary
              aria-label="新建复盘"
              className={`${button} cursor-pointer`}
            >
              ＋ 复盘 ▾
            </summary>
            <div className="absolute right-0 z-10 mt-2 grid w-36 gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-2 shadow-lg">
              <button
                type="button"
                disabled={busy}
                className={button}
                onClick={() => shortcut("week")}
              >
                本周复盘
              </button>
              <button
                type="button"
                disabled={busy}
                className={button}
                onClick={() => shortcut("month")}
              >
                本月复盘
              </button>
              <button
                type="button"
                disabled={busy}
                className={button}
                onClick={() => shortcut("year")}
              >
                本年复盘
              </button>
            </div>
          </details>
          {isWork ? <>
            <button type="button" disabled={busy} className={button} onClick={()=>newWriting("performance")}>＋ 绩效</button>
            <button type="button" disabled={busy} className={button} onClick={()=>newWriting("award")}>＋ 报奖</button>
          </> : <button type="button" disabled={busy} className={button} onClick={newMusing}>＋ 随想</button>}
        </div>
      </header>}
      {!focusWriting && <button
        ref={archiveToggle}
        type="button"
        aria-expanded={archiveOpen}
        aria-controls="timeline-history"
        onClick={() => setArchiveOpen(open => !open)}
        className="mb-3 flex min-h-11 w-full shrink-0 items-center gap-2 rounded-xl border border-[var(--border)] px-3 text-left text-xs md:hidden"
      >
        <span className="shrink-0 font-semibold">历史存档</span>
        <span className="min-w-0 flex-1 truncate text-[var(--muted-foreground)]">{title(selected)} · {labels[selected.kind]}</span>
        <span aria-hidden="true">{archiveOpen ? "▴" : "▾"}</span>
      </button>}
      {!focusWriting && (
        <div
          aria-label="存档类型筛选"
          className="mb-3 flex shrink-0 flex-wrap gap-1 md:hidden"
        >
          {typeFilters.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => {
                setFilter(value);
                setArchiveOpen(true);
              }}
              className={`${button} !px-3 whitespace-nowrap aria-pressed:!bg-[var(--primary)] aria-pressed:text-white`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col items-stretch gap-4 md:flex-row">
        {!focusWriting && <aside
          id="timeline-history"
          aria-label="历史存档"
          className={`${archiveOpen ? "flex" : "hidden"} min-h-0 flex-col rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3 max-md:max-h-[40dvh] md:flex md:h-full md:w-64 md:flex-none md:p-4`}
        >
          <h2 className="mb-3 text-xs font-semibold text-[var(--muted-foreground)]">
            历史存档
          </h2>
          <div className="mb-3"><CollectionSearch label="搜索存档" value={archiveQuery} onChange={setArchiveQuery} /></div>
          <div
            aria-label="存档类型筛选"
            className="mb-4 flex shrink-0 flex-wrap gap-1 border-b border-[var(--border)] pb-4 max-md:hidden"
          >
            {typeFilters.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className={`${button} !px-3 whitespace-nowrap aria-pressed:!bg-[var(--primary)] aria-pressed:text-white`}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain max-md:max-h-[30dvh]"
            onContextMenu={showMusings ? (event) => openMusingMenu(event, "") : undefined}
          >
          {showMusings ? (
            <>
              {musings.error && (
                <p role="alert" className="text-xs text-red-600">
                  随想加载失败。 <button className="underline" type="button" onClick={() => void musings.mutate()}>重试</button>
                </p>
              )}
              {musingError && (
                <p role="alert" className="mb-2 text-xs text-red-600">
                  {musingError}
                </p>
              )}
              {!musings.data && !musings.error && <p className="text-xs">加载中…</p>}
              {!archiveKeyword && musings.data && musings.data.items.length === 0 && musings.data.dirs.length === 0 && (
                <p className="mb-2 text-xs text-[var(--muted-foreground)]">
                  还没有随想。预算、旅行感想、理财规划这类不属于某一天的长期笔记,都可以放在这里。
                </p>
              )}
              {archiveKeyword && musings.data && musingItems.length === 0 && <p className="mb-2 text-xs text-[var(--muted-foreground)]">没有匹配的随想。</p>}
              {renderMusingNode(
                buildMusingTree(musingItems, archiveKeyword && !musingCreation ? [] : musings.data?.dirs ?? []),
                0,
              )}
              <div className="min-h-10">
                <button
                  type="button"
                  aria-label="随想根目录操作"
                  aria-haspopup="menu"
                  className="grid size-8 place-items-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] pointer-fine:sr-only pointer-fine:focus-visible:not-sr-only"
                  onClick={(event) => openMusingMenu(event, "")}
                >
                  <Ellipsis size={16} aria-hidden="true" />
                </button>
              </div>
            </>
          ) : (
          <>
          {(diary.error || reviews.error) && (
            <p role="alert" className="text-xs text-red-600">
              历史加载失败。 <button type="button" className="underline" onClick={() => { if (!isWork) void diary.mutate(); void reviews.mutate(); }}>重试</button>
            </p>
          )}
          {((!isWork && !diary.data && !diary.error) || (!reviews.data && !reviews.error)) && <p role="status" className="text-xs">加载中…</p>}
          {(isWork || diary.data) && reviews.data && !items.length && !writingItems.length && (!isWork || writing.data) && (
            <p className="text-xs text-[var(--muted-foreground)]">
              {archiveKeyword ? "没有匹配的存档。" : "暂无此类存档。"}
            </p>
          )}
          {archiveKeyword ? items.map(entry) : [...new Set(items.map((item) => displayArchiveMonth(item.kind, item.id).slice(0, 4)))].map(
            (year) => {
              const entries = items.filter((item) => displayArchiveMonth(item.kind, item.id).startsWith(year));
              return (
                <details
                  key={year}
                  open={folds[year] ?? selectedArchiveMonth.startsWith(year)}
                  onToggle={(event) => {
                    const open = event.currentTarget.open;
                    setFolds((old) =>
                      old[year] === open ? old : { ...old, [year]: open },
                    );
                  }}
                  className="mb-3"
                >
                  <summary className="cursor-pointer py-1 text-sm font-bold">
                    {year} 年
                  </summary>
                  {entries.filter((item) => item.kind === "year").map(entry)}
                  {[
                    ...new Set(
                      entries
                        .filter((item) => item.kind !== "year")
                        .map((item) => displayArchiveMonth(item.kind, item.id)),
                    ),
                  ].map((month) => (
                    <details
                      key={month}
                      open={folds[month] ?? month === selectedArchiveMonth}
                      onToggle={(event) => {
                        const open = event.currentTarget.open;
                        setFolds((old) =>
                          old[month] === open ? old : { ...old, [month]: open },
                        );
                      }}
                      className="ml-2 mt-2"
                    >
                      <summary className="cursor-pointer text-xs font-semibold text-[var(--muted-foreground)]">
                        {Number(month.slice(5))} 月
                      </summary>
                      {entries
                        .filter(
                          (item) =>
                            item.kind !== "year" && displayArchiveMonth(item.kind, item.id) === month,
                        )
                        .map(entry)}
                    </details>
                  ))}
                </details>
              );
            },
          )}
          {isWork && (filter === "all" || isWritingKind(filter as Kind)) && <>
            {writing.error && <p role="alert" className="text-xs text-red-600">绩效与获奖存档加载失败。 <button type="button" onClick={()=>void writing.mutate()} className="underline">重试</button></p>}
            {!writing.data && !writing.error && <p role="status" className="text-xs">加载工作资料…</p>}
            {(["performance","award"] as const).filter(m=>filter==="all" || filter===m).map(m=><details key={m} open className="mb-3"><summary className="cursor-pointer py-1 text-sm font-bold">{labels[m]}</summary>{renderWritingFolder(writingItems.filter(d=>d.mode===m))}</details>)}
          </>}
          </>
          )}
          </div>
          {externalVaultUrl && (
            <div className="mt-auto shrink-0 border-t border-[var(--border)] pt-3">
              <a
                href={externalVaultUrl}
                target="workasis-obsidian"
                onClick={ignis ? openIgnis : undefined}
                className="flex items-center gap-1.5 text-xs font-semibold text-[var(--primary)]"
              >
                <ArrowUpRight size={14} />
                打开 Obsidian
              </a>
            </div>
          )}
        </aside>}
        {documentMenu && <DocumentContextMenu target={documentMenu} href={documentUrl(documentMenu.file)} ignis={!!ignis} onClose={() => setDocumentMenu(null)} />}
        {musingMenu && (
          <div
            ref={musingMenuElement}
            role="menu"
            aria-label="随想新建菜单"
            className="fixed z-50 w-44 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 shadow-lg"
            style={{
              left: Math.min(musingMenu.x, window.innerWidth - 190),
              top: Math.min(musingMenu.y, window.innerHeight - 140),
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onContextMenu={(event) => event.preventDefault()}
          >
            {musingOpenUrl(musingMenu) && (
              <a
                role="menuitem"
                className="block rounded-lg px-3 py-1.5 text-xs hover:bg-[var(--muted)]"
                href={musingOpenUrl(musingMenu)!}
                target={ignis ? "workasis-obsidian" : undefined}
                onClick={event => { if (ignis) openIgnis(event); setMusingMenu(null); }}
              >
                {ignis ? "在 Ignis 中打开" : "在 Obsidian 中打开"}
              </a>
            )}
            {(
              [
                ["note", "新建随想"],
                ["folder", "新建文件夹"],
              ] as const
            ).map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                role="menuitem"
                className="block w-full rounded-lg px-3 py-1.5 text-left text-xs hover:bg-[var(--muted)]"
                onClick={() => {
                  setMusingCreation({ kind, dir: musingMenu.dir });
                  setMusingMenu(null);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <article
          inert={openingMusing}
          aria-label={isWritingKind(selected.kind) ? labels[selected.kind] : selected.kind === "musing" ? "随想" : "日记与复盘"}
          className="min-h-0 min-w-0 flex-1 rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3 overflow-y-auto overscroll-contain md:overflow-y-auto md:p-5"
        >
          {!focusWriting && <header className="mb-3 border-b border-[var(--border)] pb-3">
            <div className="flex items-center gap-1 text-xs">
              {selected.kind === "musing" || isWritingKind(selected.kind) ? (
                <h2 className="min-w-0 flex-1 truncate py-2 text-sm font-semibold" onContextMenu={event => openDocumentMenu(event, selected)}>{title(selected)}</h2>
              ) : <>
              <button type="button" aria-label="上一期" disabled={busy} className="shrink-0 rounded-lg px-1.5 py-2 disabled:opacity-40" onClick={() => shift(-1)}>&lt;</button>
              <div className="relative min-w-0 flex-1">
              <button type="button" onContextMenu={event => openDocumentMenu(event, selected)} aria-label="选择记录日期" aria-expanded={dateOpen} disabled={busy} className="w-full rounded-lg py-2 text-center text-[11px] font-semibold tabular-nums focus-visible:outline-2 disabled:opacity-40 sm:text-sm" onClick={() => { setDateOpen(v => !v); }}>{title(selected)}</button>
              <div hidden={!dateOpen} className="absolute left-0 top-full z-10 max-w-full rounded-lg border border-[var(--border)] bg-[var(--card)] p-2 shadow-lg" onKeyDown={event => { if (event.key === "Escape") { setDateOpen(false); event.currentTarget.previousElementSibling instanceof HTMLElement && event.currentTarget.previousElementSibling.focus(); } }} onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) setDateOpen(false); }}>
              <input
                aria-label={selected.kind === "diary" ? "日期" : "周期"}
                title="打开对应记录，不移动当前内容"
                type={
                  selected.kind === "year"
                    ? "number"
                    : selected.kind === "month"
                      ? "month"
                      : "date"
                }
                value={
                  selected.kind === "week" ? (anchor(selected) ?? "") : selected.id
                }
                disabled={busy}
                min={selected.kind === "year" ? "1900" : undefined}
                max={selected.kind === "year" ? "2100" : undefined}
                className="min-w-0 max-w-full rounded-lg border border-[var(--border)] bg-[var(--card)] p-2"
                onChange={(event) => {
                  const value = event.target.value;
                  const date =
                    selected.kind === "year"
                      ? `${value}-01-01`
                      : selected.kind === "month"
                        ? `${value}-01`
                        : value;
                  if (
                    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
                    dayjs(date).format("YYYY-MM-DD") === date
                  )
                    select(period(selected.kind as "diary" | "week" | "month" | "year", date));
                }}
              />
              </div>
              </div>
                <button
                  type="button"
                  aria-label="下一期"
                  disabled={busy}
                  className="shrink-0 rounded-lg px-1.5 py-2 disabled:opacity-40"
                  onClick={() => shift(1)}
                >
                  &gt;
                </button>
              </>}
                <div
                  ref={setMusingActionsTarget}
                  className="flex shrink-0 items-center gap-1"
                  role="group"
                  aria-label="笔记操作"
                  hidden={selected.kind !== "musing"}
                />
            </div>
            {completeWeek && <button type="button" disabled={busy} className="text-xs text-[var(--primary)] underline" onClick={() => select({ kind: "week", id: completeWeek })}>查看完整周复盘</button>}
            {selected.kind !== "year" && selected.kind !== "musing" && !isWritingKind(selected.kind) && (
              <div className="mt-1 text-right">
                <Link
                  href={
                    selected.kind === "diary"
                      ? taskbookDayHref(selected.id, mode)
                      : `${modePath(mode, "/taskbook")}?date=${anchor(selected)!}&tier=${selected.kind}`
                  }
                  className="text-xs text-[var(--primary)] underline"
                >
                  {isWork
                    ? selected.kind === "week"
                      ? "本周事项 →"
                      : "本月事项 →"
                    : selected.kind === "diary"
                      ? "这天的打卡与事项 →"
                      : selected.kind === "week"
                        ? "本周打卡与事项 →"
                        : "本月打卡与事项 →"}
                </Link>
              </div>
            )}
          </header>}
          {isWritingKind(selected.kind) ? (
            <PerformanceWorkspace key={`${selected.kind}:${selected.id}`} mode={selected.kind} today={today()} documentRel={selected.id.startsWith("draft:")?undefined:selected.id} control={control} onBusyChange={setBusy} focused={focusWriting} onFocus={()=>setFocusWriting(v=>!v)} onSaved={rel=>{void writing.mutate();setSelected({kind:selected.kind as WritingMode,id:rel});}} />
          ) : selected.kind === "diary" ? (
            <DiaryArchive
              key={`diary:${selected.id}`}
              initialDate={selected.id}
              initialEdit={selected.edit}
              embedded
              control={control}
              onBusyChange={setBusy}
            />
          ) : selected.kind === "musing" ? (
            <MusingEditor
              key={`musing:${selected.id}`}
              rel={selected.id}
              initialEdit={selected.edit}
              actionsTarget={musingActionsTarget}
              control={control}
              onBusyChange={setBusy}
            />
          ) : (
            <>
              {!isWork && (selected.kind as string) === "week" && (
                <WeekEvents days={reviewWeekDates(selected.id)} />
              )}
              <ReviewEditor
                key={`review:${selected.id}`}
                initialId={selected.id}
                initialKind={selected.kind as "week" | "month" | "year"}
                initialEdit={selected.edit}
                embedded
                control={control}
                onBusyChange={setBusy}
                domain={mode}
              />
            </>
          )}
        </article>
      </div>
    </div>
  );
}
