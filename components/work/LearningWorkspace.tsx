"use client";

import { readStreamEvents, type StreamActivity } from "@/lib/agent/stream-events";
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowDownToLine, ArrowUpRight, BookOpen, Check, ChevronRight, Ellipsis, FileText, FolderOpen, Library, Loader2, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Search, Sparkles, Upload, X } from "lucide-react";
import useSWR from "swr";
import DocumentContextMenu, { type DocumentMenuTarget } from "@/components/DocumentContextMenu";
import ReviewMarkdown from "@/components/review/ReviewMarkdown";
import KnowledgeTree, { type Grouping, type KnowledgeEntry } from "./knowledge/KnowledgeTree";
import { obsidianUriForVault, type ObsidianVaultName } from "@/lib/settings/obsidian-uri";
import { editorUrl, openIgnis } from "@/lib/work/learning/editor";
import { linkedMarkdown } from "@/lib/work/learning/markdown";
import CollectionHeader, { collectionAction } from "@/components/ui/CollectionHeader";
import "./knowledge/knowledge.css";

type Selected = { rel: string; content: string; title: string; backlinks?: { rel: string; title: string }[] };
type Repair = { id: string; summary: string; pages: { rel: string; before: string; content: string }[] };
type Catalog = { files: KnowledgeEntry[]; directories: string[]; treeDirectories?: string[]; ignisUrl: string | null; lintReport: { report: string; date: string } | null };
const DRAFT_KEY = "workasis-knowledge-capture-v3";
const NARROW_LAYOUT = "(max-width: 760px)";

async function api<T>(payload?: Record<string, unknown> | FormData, query = "", onActivity?: (activity: StreamActivity) => void): Promise<T> {
  const response = await fetch(`/api/work/learning${query}`, payload ? {
    method: "POST", ...(payload instanceof FormData ? { body: payload } : { headers: { "content-type": "application/json", ...(onActivity ? { accept: "text/event-stream" } : {}) }, body: JSON.stringify(payload) }),
  } : { cache: "no-store" });
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    const terminal = await readStreamEvents<T>(response, event => {
      if (event.type === "activity") onActivity?.(event.activity);
    });
    if (terminal.status !== "success" || terminal.result === undefined) throw new Error(terminal.error ?? "操作未完成");
    return terminal.result;
  }
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "操作失败");
  return body;
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const folderLabel = (rel: string) => rel.replace(/^Work\/raw\//, "").replace(/^00-杂七杂八\//, "");
/** 目录分组：一级目录为组头，子目录缩进在组内；会议纪要的 年/月 只显示最近一个月，更早的收进折叠组。 */
function directoryOptions(directories: string[]) {
  const short = (d: string) => d.replace(/^Work\/raw\//, "");
  const meeting = /^00-杂七杂八\/会议纪要\/(20\d{2})\/(\d{2})$/;
  const byRoot = new Map<string, { root: string | null; subs: { value: string; label: string }[]; history: { value: string; label: string }[] }>();
  for (const d of directories) {
    const s = short(d), top = s.split("/")[0];
    if (!byRoot.has(top)) byRoot.set(top, { root: null, subs: [], history: [] });
    const group = byRoot.get(top)!;
    if (s === top) { group.root = d; continue; }
    const label = s.slice(top.length + 1);
    const m = meeting.exec(s);
    if (m) {
      // 只把最近的月份平铺，更早的收进历史组
      (group.subs.some(x => meeting.exec(short(x.value))) ? group.history : group.subs).push({ value: d, label });
    } else group.subs.push({ value: d, label });
  }
  return [...byRoot.entries()].map(([name, g]) => ({ name, ...g }));
}
export default function LearningWorkspace() {
  const [documentMenu, setDocumentMenu] = useState<DocumentMenuTarget | null>(null);
  const vault = useSWR<ObsidianVaultName>("/api/vault-name", (url: string) => fetch(url).then(response => response.json()));
  const [catalog, setCatalog] = useState<Catalog>({ files: [], directories: [], ignisUrl: null, lintReport: null });
  const [view, setView] = useState<"capture" | "library" | "maintenance">("capture");
  const [selected, setSelected] = useState<Selected | null>(null);
  const selectionRef = useRef<{ rel: string; id?: string } | null>(null);
  const readVersion = useRef(0);
  const pendingAnchor = useRef("");
  const readerHeading = useRef<HTMLHeadingElement>(null);
  const focusReader = useRef(false);
  const refreshVersion = useRef(0);
  const explicitRefresh = useRef(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const busyRef = useRef(false);
  const describeActivity = (activity: StreamActivity) => {
    const phase = activity.phase === "connecting" || activity.phase === "queued" ? "连接 AI" :
      activity.phase === "output" || activity.phase === "finished" ? "正在校验结果" : "AI 正在处理";
    setBusy(`${phase}（${Math.floor(activity.elapsedMs / 1000)} 秒）`);
  };
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [queuedJob, setQueuedJob] = useState<string | null>(null);
  const { data: job } = useSWR<{ status: "queued" | "running" | "done" | "failed" | null }>(
    queuedJob ? `?job=${encodeURIComponent(queuedJob)}` : null,
    query => api(undefined, query),
    { refreshInterval: current => !current || current.status === "queued" || current.status === "running" ? 2000 : 0 },
  );
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [directory, setDirectory] = useState("");
  const [manualDirectory, setManualDirectory] = useState(false);
  const [routeReason, setRouteReason] = useState("");
  const [draftReady, setDraftReady] = useState(false);
  const [organize, setOrganize] = useState(true);
  const [grouping, setGrouping] = useState<Grouping>("directory");
  const [kind, setKind] = useState("all");
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<KnowledgeEntry[] | null>(null);
  const [treeHidden, setTreeHidden] = useState(false);
  const [importing, setImporting] = useState(false);
  const [url, setUrl] = useState("");
  const [paste, setPaste] = useState("");
  const [report, setReport] = useState("");
  const [instruction, setInstruction] = useState("");
  const [repair, setRepair] = useState<Repair | null>(null);
  const [selection, setSelection] = useState("");

  useEffect(() => {
    if (!selected) return;
    if (pendingAnchor.current) {
      document.getElementById(pendingAnchor.current)?.scrollIntoView({ block: "start" });
    } else if (focusReader.current && window.matchMedia(NARROW_LAYOUT).matches) {
      readerHeading.current?.focus({ preventScroll: true });
      readerHeading.current?.scrollIntoView({ block: "nearest" });
    }
    pendingAnchor.current = "";
    focusReader.current = false;
  }, [selected]);

  const open = useCallback(async (file: { rel: string; id?: string }) => {
    selectionRef.current = file;
    const version = ++readVersion.current;
    setSelected(null);
    const body = await api<Selected>(undefined, `?rel=${encodeURIComponent(file.rel)}`);
    if (version === readVersion.current) {
      if (window.matchMedia(NARROW_LAYOUT).matches) setTreeHidden(true);
      focusReader.current = true;
      setSelected(body);
    }
  }, []);
  const refresh = useCallback(async (readCurrent = false) => {
    const version = ++refreshVersion.current;
    if (readCurrent) explicitRefresh.current = version;
    const body = await api<Catalog>();
    const latestCatalog = version === refreshVersion.current;
    if (!latestCatalog && (!readCurrent || explicitRefresh.current !== version)) return;
    if (latestCatalog) setCatalog({ ...body, directories: body.directories ?? [] });
    const current = selectionRef.current;
    if (current) {
      const found = body.files.find(f => current.id ? f.id === current.id : f.rel === current.rel);
      if (!found && latestCatalog) {
        selectionRef.current = null;
        ++readVersion.current;
        setSelected(null);
        setNotice("这篇文档已移动或删除，请从目录重新选择。");
      } else if (found && readCurrent) {
        const selectionVersion = readVersion.current;
        const document = await api<Selected>(undefined, `?rel=${encodeURIComponent(found.rel)}`);
        if (version === explicitRefresh.current && selectionVersion === readVersion.current) {
          selectionRef.current = { rel: found.rel, id: found.id };
          setSelected(document);
        }
      }
    }
  }, []);
  useEffect(() => {
    void refresh().then(async () => {
      const rel = new URLSearchParams(window.location.search).get("rel");
      if (rel) {
        try { pendingAnchor.current = decodeURIComponent(window.location.hash.slice(1)); } catch { pendingAnchor.current = ""; }
        setView("library"); await open({ rel });
      }
    }).catch(e => setError(message(e))).finally(() => setLoading(false));
    const focus = () => { if (document.visibilityState === "visible") void refresh().catch(e => setError(message(e))); };
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    const onSelection = () => setSelection(window.getSelection()?.toString().trim() ?? "");
    document.addEventListener("selectionchange", onSelection);
    return () => { window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", focus); document.removeEventListener("selectionchange", onSelection); };
  }, [refresh, open]);
  useEffect(() => {
    try {
      const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null");
      // Restore the browser draft after hydration before enabling persistence.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (draft) { setTitle(draft.title ?? ""); setNote(draft.note ?? ""); setDirectory(draft.directory ?? ""); setManualDirectory(!!draft.manualDirectory); setOrganize(draft.organize !== false); }
      setTreeHidden(localStorage.getItem("knowledge-tree-hidden") === "true");
    } catch { /* Invalid local draft must not prevent opening the workspace. */ }
    setDraftReady(true);
  }, []);
  useEffect(() => {
    if (!draftReady) return;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ title, note, directory, manualDirectory, organize })); }
    // Report an external storage failure while preserving the current draft.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    catch { setError("浏览器无法保存草稿，请在离开前点击「记下」。"); }
  }, [title, note, directory, manualDirectory, organize, draftReady]);
  useEffect(() => {
    if (!draftReady || manualDirectory) return;
    let active = true;
    const timer = setTimeout(() => {
      void api<{ directory: string; reason: string }>({ action: "route", title, content: note }).then(result => {
        if (active) { setDirectory(result.directory); setRouteReason(result.reason); }
      }).catch(() => { if (active) setRouteReason("暂时无法判断，请选择保存目录"); });
    }, 650);
    return () => { active = false; clearTimeout(timer); };
  }, [title, note, manualDirectory, draftReady]);
  useEffect(() => {
    if (!query.trim()) return;
    let active = true;
    const timer = setTimeout(() => void api<Catalog>(undefined, `?q=${encodeURIComponent(query.trim())}`)
      .then(body => { if (active) setSearchResults(body.files); }).catch(e => { if (active) setError(message(e)); }), 250);
    return () => { active = false; clearTimeout(timer); };
  }, [query, catalog]);

  useEffect(() => {
    if (!job || job.status === "queued" || job.status === "running") return;
    void refresh().catch(() => {});
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a completed job replaces its queued status.
    setQueuedJob(null);
    setNotice(job.status === "done" ? "AI 整理已完成" : "原文已保存，可在「整理与修复」中重试");
  }, [job, refresh]);

  async function capture(payload: Record<string, unknown> | FormData) {
    const result = await api<{ rel: string; job: string | null }>(payload, "?background=1");
    setQueuedJob(result.job);
    setNotice(result.job ? "原文已保存 · 等待 AI 整理" : "原文已保存，可在「整理与修复」中重试");
  }

  async function run(label: string, action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(label); setError(""); setNotice("");
    try { await action(); } catch (e) { setError(message(e)); }
    finally { busyRef.current = false; setBusy(""); await refresh().catch(e => setError(message(e))); }
  }
  function preview(file: KnowledgeEntry) {
    setView("library");
    void open(file).catch(e => setError(message(e)));
  }
  function toggleTree() {
    setTreeHidden(v => { try { localStorage.setItem("knowledge-tree-hidden", String(!v)); } catch { /* Optional preference. */ } return !v; });
  }
  async function saveNote() {
    await run("正在保存", async () => {
      const result = await api<{ rel: string; job?: string | null }>(
        { action: "note", title, content: note, ...(manualDirectory ? { directory } : {}) },
        organize ? "?background=1" : "",
      );
      setTitle(""); setNote("");
      if (result.job) setQueuedJob(result.job);
      setNotice("已保存到 " + folderLabel(result.rel.split("/").slice(0, -1).join("/")) +
        (result.job ? " · 等待 AI 整理" : organize ? " · 可在「整理与修复」中重试" : ""));
    });
  }
  async function askAboutPage() {
    if (!selected) return;
    const quote = selection || selected.title;
    try {
      await navigator.clipboard.writeText(`关于 [[${selected.rel.slice(5, -3)}]]：\n${quote}`);
      document.querySelector<HTMLButtonElement>('[aria-label="打开 AI"]')?.click();
      setNotice("已复制引用，可粘贴到 AI 对话中提问。");
    } catch { setError("无法复制引用，请选择正文后手动复制。"); }
  }
  const files = catalog.files;
  // 巡检报告常驻：刚跑完的用新报告，否则展示 log.md 里最近一次的结果
  const shownReport = report || catalog.lintReport?.report || "";
  const shownReportDate = report ? "" : catalog.lintReport?.date ?? "";
  const shown = (query.trim() ? searchResults ?? [] : files).filter(f => kind === "all" || f.kind === kind);
  const pending = files.filter(f => f.kind === "source" && f.status !== "已整理");
  const missing = files.filter(f => f.kind === "wiki" && f.missingSources?.length);
  const recent = [...files].sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0)).slice(0, 5);
  const original = selected && /^original: (.+)$/m.exec(selected.content)?.[1];
  // 文件名已经作为页面标题单独展示；正文保留 Obsidian 中的全部 Markdown 内容。
  const markdown = selected?.content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "") ?? "";
  const ignis = catalog.ignisUrl;
  const editorName = ignis ? "Ignis" : "Obsidian";
  const openUrl = (rel?: string) => ignis ? editorUrl(ignis, rel) : obsidianUriForVault(vault.data, rel);
  function openDocumentMenu(event: MouseEvent<HTMLElement>, file: string) {
    event.preventDefault();
    const trigger = event.type === "click" ? event.currentTarget : undefined;
    const rect = trigger?.getBoundingClientRect();
    setDocumentMenu({
      x: rect?.left ?? event.clientX,
      y: rect?.bottom ?? event.clientY,
      directory: file.split("/").slice(0, -1).join("/"),
      file,
      trigger,
    });
  }
  async function createInTree(kind: "note" | "folder", target: string) {
    const rel = kind === "note" && !target.endsWith(".md") ? `${target}.md` : target;
    const result = await api<{ rel: string }>({ action: kind === "note" ? "create-note" : "create-folder", rel });
    setQuery(""); setSearchResults(null); setKind("all");
    await refresh();
    if (kind === "note") await open({ rel: result.rel });
    setNotice(kind === "note" ? "文档已新建。" : "文件夹已新建。");
  }

  const tabs = [{ id: "capture", label: "随手记录", Icon: Plus }, { id: "library", label: "全部知识", Icon: Library }, { id: "maintenance", label: "整理与修复", Icon: Sparkles }] as const;
  const railTitle = view === "capture" ? "最近记录" : view === "library" ? "目录" : "待处理";

  return <div className="knowledge-workspace">
    {documentMenu && <DocumentContextMenu target={documentMenu} href={openUrl(documentMenu.file)} ignis={!!ignis} onClose={() => setDocumentMenu(null)} />}
    <CollectionHeader title="知识库">
      {view === "library" && treeHidden && <button className="kw-icon" aria-label="展开目录树" title="展开目录树" onClick={toggleTree}><PanelLeftOpen size={17} /></button>}
      <button className="kw-icon" aria-label="刷新知识库" disabled={!!busy} onClick={() => { setError(""); void refresh(true).catch(e => setError(message(e))); }}><RefreshCw size={16} /></button>
      <button className={`${collectionAction} kw-header-action`} onClick={() => setImporting(v => !v)}><Upload size={15} />导入资料</button>
    </CollectionHeader>
    <nav className="kw-tabs" aria-label="知识库视图">
      {tabs.map(({ id, label, Icon }) => <button key={id} type="button" aria-pressed={view === id} className={view === id ? "active" : ""} onClick={() => setView(id)}><Icon size={15} />{label}{id === "maintenance" && pending.length > 0 && <span className="kw-count">{pending.length}</span>}</button>)}
    </nav>
    <div className="kw-layout">
      <aside className={`kw-rail ${view === "library" && treeHidden ? "rail-hidden" : ""}`}>
        <div className="kw-rail-body">
          {view === "library" ? <>
            <div className="kw-rail-heading"><span>{railTitle}</span><button className="kw-icon" aria-label="收起目录树" title="收起目录树" onClick={toggleTree}><PanelLeftClose size={15} /></button></div>
            <label className="kw-search"><Search size={15} /><input aria-label="搜索知识库全文" placeholder="搜索标题与全文" maxLength={500} value={query} onChange={e => { setQuery(e.target.value); setSearchResults(null); }} /></label>
            <div className="kw-filters"><select aria-label="知识分组方式" value={grouping} onChange={e => setGrouping(e.target.value as Grouping)}><option value="directory">按目录</option><option value="topic">按主题</option><option value="project">按项目</option></select><select aria-label="文档类型" value={kind} onChange={e => setKind(e.target.value)}><option value="all">全部文档</option><option value="wiki">知识页</option><option value="source">原始资料</option></select></div>
            <KnowledgeTree files={shown} grouping={grouping} selected={selected?.rel} ignis={ignis} onPreview={preview} searching={!!query.trim()} directories={(catalog.treeDirectories ?? []).filter(d => kind === "all" || (kind === "source" ? d.startsWith("Work/raw") : d.startsWith("Work/wiki")))} openUrl={openUrl} onCreate={createInTree} />
          </> : view === "capture" ? <>
            <div className="kw-rail-heading"><span>{railTitle}</span></div>
            {loading ? <p className="kw-muted">正在读取…</p> : !recent.length ? <p className="kw-empty-small">还没有记录</p> : recent.map(file => <button key={file.rel} className="kw-rail-item" onClick={() => preview(file)}><FileText size={14} /><span><b>{file.title}</b><small>{file.kind === "source" ? (file.status ?? "原始资料") : "知识页"}</small></span></button>)}
          </> : <>
            <div className="kw-rail-heading"><span>{railTitle}</span></div>
            {!pending.length ? <p className="kw-empty-small">都整理好了</p> : pending.map(file => <button key={file.rel} className="kw-rail-item" onClick={() => preview(file)}><FileText size={14} /><span><b>{file.title}</b><small>{file.status}</small></span></button>)}
          </>}
        </div>
        <div className="kw-rail-footer">{openUrl() && <a href={openUrl()!} onClick={ignis ? openIgnis : undefined} target={ignis ? "workasis-obsidian" : undefined}><ArrowUpRight size={14} />打开 {editorName}</a>}</div>
      </aside>
      <div className="kw-content">
        <div className="kw-notifications" aria-live="polite">
          {busy && <p className="kw-status"><Loader2 size={15} className="kw-spin" />{busy}…</p>}
          {notice && <p className="kw-status"><Check size={15} />{notice}</p>}
          {error && <p role="alert" className="kw-error">{error}<button aria-label="关闭错误提示" onClick={() => setError("")}><X size={15} /></button></p>}
        </div>
        {importing && <section className="kw-import">
          <div className="kw-section-heading"><h2>带进一份新资料</h2><button className="kw-icon" aria-label="关闭导入" onClick={() => setImporting(false)}><X size={17} /></button></div>
          <form onSubmit={e => { e.preventDefault(); void run("正在导入", async () => { await capture({ action: "import", url }); setUrl(""); }); }}>
            <input aria-label="网页地址" type="url" placeholder="粘贴网页链接…" required value={url} onChange={e => setUrl(e.target.value)} /><button className="kw-primary" disabled={!!busy}>导入网页</button>
          </form>
          <label className="kw-upload"><Upload size={16} />选择 PDF、Markdown、TXT 或 HTML
            <input aria-label="上传资料" type="file" accept=".pdf,.md,.txt,.html,.htm" disabled={!!busy} onChange={e => {
              const file = e.target.files?.[0]; if (!file) return;
              if (file.size > 12 * 1024 * 1024) { setError("文件超过 12 MB"); return; }
              const data = new FormData(); data.set("file", file);
              void run("正在导入", async () => { await capture(data); });
              e.target.value = "";
            }} />
          </label><p className="kw-muted">最多 12 MB · 原件会保留，导入后自动整理</p>
          <form className="kw-paste" onSubmit={e => { e.preventDefault(); void run("正在导入", async () => { await capture({ action: "import-paste", content: paste }); setPaste(""); }); }}>
            <textarea aria-label="粘贴网页内容" placeholder="网页打不开（403/需登录）时：在浏览器里用 Obsidian Web Clipper 等工具复制正文（Markdown 或网页源码），粘贴到这里…" maxLength={12000000} rows={5} value={paste} disabled={!!busy} onChange={e => setPaste(e.target.value)} />
            <button className="kw-primary" disabled={!!busy || !paste.trim()}>导入粘贴内容</button>
          </form>
        </section>}
        {view === "capture" && <div className="kw-capture">
          <form className="kw-composer" onSubmit={e => { e.preventDefault(); void saveNote(); }} onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.requestSubmit(); } }}>
            <input className="kw-title-input" aria-label="笔记标题" placeholder="给这段内容一个标题" required maxLength={200} value={title} disabled={!!busy} onChange={e => setTitle(e.target.value)} />
            <textarea className="kw-note-input" aria-label="笔记正文" placeholder={"从这里开始写…\n\n支持 Markdown，不必先把思路整理好。"} required maxLength={100000} value={note} disabled={!!busy} onChange={e => setNote(e.target.value)} />
            <div className="kw-route"><FolderOpen size={15} /><span>{manualDirectory ? "保存到" : "建议保存到"}</span><select aria-label="保存目录" value={directory} onChange={e => { setDirectory(e.target.value); setManualDirectory(true); }}>
              <option value="" disabled>选择目录</option>
              {!manualDirectory && directory && <option value={directory}>✨ {folderLabel(directory)}（建议）</option>}
              {directoryOptions(catalog.directories).flatMap(g => [
                <optgroup key={g.name} label={g.name}>
                  {g.root && g.root !== directory && <option value={g.root}>{g.name}（根目录）</option>}
                  {g.subs.filter(s => s.value !== directory).map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                </optgroup>,
                ...(g.history.length ? [<optgroup key={`${g.name}-history`} label="会议纪要 · 更早月份">
                  {g.history.filter(s => s.value !== directory).map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                </optgroup>] : []),
              ])}
            </select>{manualDirectory && <button type="button" onClick={() => setManualDirectory(false)}>重新判断</button>}</div>
            {routeReason && !manualDirectory && <p className="kw-route-reason">{routeReason}</p>}
            <div className="kw-composer-footer"><label><input type="checkbox" checked={organize} onChange={e => setOrganize(e.target.checked)} />保存后让 AI 整理</label><button className="kw-primary" disabled={!!busy || !directory || !title.trim() || !note.trim()}><Plus size={16} />记下</button></div>
          </form>
          <p className="kw-save-hint">{note || title ? "草稿保存在当前浏览器" : "标题和正文会保存为 Markdown"}<span>⌘ / Ctrl + Enter 保存</span></p>
        </div>}
        {view === "library" && <div className="kw-reader-layout"><article className="kw-reader" onClick={e => {
          const link = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="/work/knowledge?rel="]');
          if (!link) return;
          const target = new URL(link.href);
          const rel = target.searchParams.get("rel");
          try { pendingAnchor.current = decodeURIComponent(target.hash.slice(1)); } catch { pendingAnchor.current = ""; }
          if (rel) { e.preventDefault(); void open(files.find(f => f.rel === rel) ?? { rel }).catch(err => setError(message(err))); }
        }}>
          {selected ? <>
            <div className="kw-reader-toolbar"><span>{selected.rel.startsWith("Work/raw/") ? "原始资料" : "知识页"}</span></div>
            <div className="flex min-w-0 items-start justify-between gap-2">
              <h2 ref={readerHeading} tabIndex={-1} className="kw-reader-title min-w-0" onContextMenu={event => openDocumentMenu(event, selected.rel)}>{selected.title}</h2>
              <button className="kw-icon shrink-0" type="button" aria-label="文档更多操作" aria-haspopup="menu" onClick={event => openDocumentMenu(event, selected.rel)}><Ellipsis size={18} aria-hidden="true" /></button>
            </div>
            <div className="kw-prose"><ReviewMarkdown content={linkedMarkdown(markdown, catalog.files, selected.rel)} domain="work" knowledgeRel={selected.rel} /></div>
          </> : <div className="kw-reader-empty"><BookOpen size={32} /><h2>让知识彼此连接</h2><p>从目录选择一篇文档阅读。</p></div>}
        </article>
        {selected && <aside className="kw-aside">
          <div className="kw-aside-section"><h3>操作</h3>
            <button className="kw-aside-action" onClick={() => void askAboutPage()}><Sparkles size={14} /><span><b>引用并提问</b><small>复制当前内容到 AI 对话</small></span></button>
            {original && <a className="kw-aside-action" href={`/api/work/learning?download=1&rel=${encodeURIComponent(original)}`}><ArrowDownToLine size={14} /><span><b>下载原件</b><small>导入时的原始文件</small></span></a>}
            {selected.rel.startsWith("Work/raw/") && <button className="kw-aside-action" disabled={!!busy} onClick={() => void run("AI 正在整理", async () => { const result = await api<{ summary: string }>({ action: "ingest", rel: selected.rel }, "", describeActivity); setNotice(result.summary); })}><Sparkles size={14} /><span><b>让 AI 整理</b><small>把这份资料接入知识网络</small></span></button>}
          </div>
          <div className="kw-aside-section"><h3>相关信息</h3>
            <p className="kw-aside-meta">{selected.rel.replace(/^Work\//, "")}</p>
            {!!selected.backlinks?.length ? <div className="kw-aside-links"><small>被这些知识页引用</small>{selected.backlinks.map(f => <button key={f.rel} onClick={() => void open(f).catch(e => setError(message(e)))}>{f.title}<ArrowUpRight size={12} /></button>)}</div> : <small className="kw-aside-meta">还没有其他知识页引用它</small>}
          </div>
        </aside>}
      </div>}
        {view === "maintenance" && <div className="kw-maintenance">
          <section className="kw-maintenance-section"><div className="kw-section-heading"><h2>等待整理 <span className="kw-count">{pending.length}</span></h2><button className="kw-button" disabled={!!busy || !files.length} onClick={() => void run("正在巡检", async () => { const result = await api<{ report: string }>({ action: "lint" }, "", describeActivity); setReport(result.report); })}><Sparkles size={15} />检查知识库</button></div>
            {!pending.length ? <p className="kw-muted">当前资料都已整理，新增或修改后会在这里出现。</p> : pending.map(file => <div className="kw-pending" key={file.rel}><FileText size={17} /><button onClick={() => preview(file)}>{file.title}<small>{file.status}</small></button><button className="kw-button" disabled={!!busy} onClick={() => void run("正在安排整理", () => capture({ action: "ingest", rel: file.rel }))}>{file.status === "解析失败" ? "重试解析与整理" : "整理"}</button></div>)}
          </section>
          {!!missing.length && <section className="kw-maintenance-section"><h2>需要检查来源</h2><p className="kw-muted">以下知识页引用的资料已无法定位，可能被移动或删除。请核实依据后再修复。</p>{missing.map(file => <div className="kw-pending" key={file.rel}><FileText size={17} /><button onClick={() => preview(file)}>{file.title}<small>{file.missingSources?.length} 个来源无法定位</small></button><button className="kw-button" onClick={() => setInstruction(`请检查 ${file.rel} 的缺失来源。保留已有主张和来源记录，对无法核实的内容标注待核实，不编造替代证据。`)}>准备修复</button></div>)}</section>}
          {shownReport && <section className="kw-maintenance-section"><h2>巡检发现{shownReportDate ? `（${shownReportDate}）` : ""}</h2><p className="kw-muted">结果会保留在 wiki/log.md，处理后可在下方让 AI 修复，或重新巡检。</p><div className="kw-prose"><ReviewMarkdown content={linkedMarkdown(shownReport, files)} domain="work" /></div></section>}
          <section className="kw-maintenance-section"><h2>把问题交给 AI，一起修好</h2><p className="kw-muted">描述需要纠正的地方，先看修改建议，再应用到知识页。</p><textarea aria-label="修复说明" placeholder="例如：交付时间的两种说法有冲突，请保留来源并补充适用范围。" maxLength={10000} value={instruction} onChange={e => setInstruction(e.target.value)} /><button className="kw-primary" disabled={!!busy || !instruction.trim()} onClick={() => void run("正在生成修复建议", async () => setRepair(await api<Repair>({ action: "repair-preview", instruction }, "", describeActivity)))}><Sparkles size={15} />预览修复建议</button>
            {repair && <div className="kw-repair"><p>{repair.summary}</p>{repair.pages.map(p => <details key={p.rel} open><summary>{p.rel.replace("Work/wiki/", "")}</summary><div className="kw-comparison"><div><h3>修改前</h3><pre>{p.before}</pre></div><div><h3>修改后</h3><pre>{p.content}</pre></div></div></details>)}<div className="kw-actions"><button className="kw-button" disabled={!!busy} onClick={() => setRepair(null)}>放弃建议</button><button className="kw-primary" disabled={!!busy} onClick={() => void run("正在应用修复", async () => { const result = await api<{ summary: string }>({ action: "repair-apply", id: repair.id }); setNotice(result.summary); setRepair(null); })}>确认应用修改</button></div></div>}
          </section>
        </div>}
      </div>
    </div>
  </div>;
}

