"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Folder } from "lucide-react";
import InlineNameInput from "@/components/timeline/InlineNameInput";
import DocumentContextMenu, { type DocumentMenuTarget } from "@/components/DocumentContextMenu";

export type KnowledgeEntry = {
  rel: string; id?: string; title: string; kind: "source" | "wiki"; preview: string;
  status?: string; mtime?: number; topics?: string[]; projects?: string[]; missingSources?: string[];
};
export type Grouping = "directory" | "topic" | "project";
type Branch = { key: string; name: string; children: Map<string, Branch>; files: KnowledgeEntry[] };

function groups(file: KnowledgeEntry, grouping: Grouping) {
  if (grouping === "directory") return [file.rel.replace(/^Work\/raw\//, "原始资料/").replace(/^Work\/wiki\//, "知识/").split("/").slice(0, -1).join("/")];
  const values = grouping === "topic" ? file.topics : file.projects;
  if (values?.length) return values.map(v => v.replace(/^\[\[(?:Work\/)?wiki\/(?:主题|项目)\//, "").replace(/\]\]$/, "").replace(/\.md$/, ""));
  const prefix = grouping === "topic" ? "Work/wiki/主题/" : "Work/wiki/项目/";
  if (file.rel.startsWith(prefix)) return [file.title];
  return [grouping === "topic" ? "未关联主题" : "未关联项目"];
}

export default function KnowledgeTree({ files, grouping, selected, ignis, onPreview, searching, directories = [], openUrl, onCreate }: {
  files: KnowledgeEntry[]; grouping: Grouping; selected?: string; ignis: string | null;
  onPreview: (file: KnowledgeEntry) => void; searching: boolean;
  directories?: string[]; openUrl: (rel: string) => string | null;
  onCreate: (kind: "note" | "folder", rel: string) => Promise<void>;
}) {
  const [menu, setMenu] = useState<DocumentMenuTarget | null>(null);
  const [creation, setCreation] = useState<{ kind: "note" | "folder"; directory: string } | null>(null);
  function context(event: React.MouseEvent, directory: string, file?: string) {
    event.preventDefault(); event.stopPropagation();
    setCreation(null);
    setMenu({ x: event.clientX, y: event.clientY, directory, file });
  }
  const directoryLabel = (rel: string) => rel.replace(/^Work\/raw(?=\/|$)/, "原始资料").replace(/^Work\/wiki(?=\/|$)/, "知识");
  const actualDirectory = (key: string) => key.replace(/^\/原始资料(?=\/|$)/, "Work/raw").replace(/^\/知识(?=\/|$)/, "Work/wiki");
  function nameInput(directory: string) {
    return creation?.directory === directory && <InlineNameInput target={directory} busy={false} onCancel={() => setCreation(null)} onSubmit={async rel => {
      await onCreate(creation.kind, rel);
      if (creation.kind === "folder") {
        let key = "";
        const keys = directoryLabel(rel).split("/").map(part => key += `/${part}`);
        update([...new Set([...expanded, ...keys])]);
      }
      setCreation(null);
    }} />;
  }
  const [expanded, setExpanded] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const roots = useMemo(() => {
    const root: Branch = { key: "", name: "", children: new Map(), files: [] };
    if (grouping === "directory" && !searching) for (const directory of directories) {
      let node = root;
      for (const name of directoryLabel(directory).split("/")) {
        const key = `${node.key}/${name}`;
        if (!node.children.has(name)) node.children.set(name, { key, name, children: new Map(), files: [] });
        node = node.children.get(name)!;
      }
    }
    for (const file of files) for (const group of groups(file, grouping)) {
      let node = root;
      for (const name of group.split("/").filter(Boolean)) {
        const key = `${node.key}/${name}`;
        if (!node.children.has(name)) node.children.set(name, { key, name, children: new Map(), files: [] });
        node = node.children.get(name)!;
      }
      node.files.push(file);
    }
    return root;
  }, [files, grouping, directories, searching]);
  useEffect(() => {
    // Restore expansion preferences from browser storage when grouping changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { setExpanded(JSON.parse(localStorage.getItem(`knowledge-tree-${grouping}`) ?? "null") ?? [...roots.children.values()].map(n => n.key)); }
    catch { setExpanded([...roots.children.values()].map(n => n.key)); }
    setReady(true);
    // Data refresh preserves the user's expansion choices.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grouping]);
  function update(next: string[]) {
    setExpanded(next);
    try { localStorage.setItem(`knowledge-tree-${grouping}`, JSON.stringify(next)); } catch { /* Optional preference. */ }
  }
  // 自动显示当前文件：右侧打开的文档在左侧目录中展开并滚动到可见位置
  //（等同 Obsidian 的 Reveal current file）。
  useEffect(() => {
    if (!selected || !ready) return;
    const file = files.find(f => f.rel === selected);
    if (!file) return;
    const keys: string[] = [];
    for (const group of groups(file, grouping)) {
      let key = "";
      for (const name of group.split("/").filter(Boolean)) { key += `/${name}`; keys.push(key); }
    }
    // Reveal an externally selected document in the directory tree.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setExpanded(prev => {
      if (keys.every(k => prev.includes(k))) return prev;
      const next = [...new Set([...prev, ...keys])];
      try { localStorage.setItem(`knowledge-tree-${grouping}`, JSON.stringify(next)); } catch { /* Optional preference. */ }
      return next;
    });
    // 等展开渲染完再滚动
    requestAnimationFrame(() => {
      rootRef.current?.querySelector<HTMLElement>(`[data-rel="${CSS.escape(selected)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, ready, grouping]);
  function render(node: Branch, depth: number) {
    // Collapse chains of single-child, file-less branches into one labeled node
    // (Work/wiki/主题 shows as one "知识/主题" row instead of two indented rows).
    // Flatten only one structural hop (e.g. Work/wiki → 知识/主题) so deep
    // real hierarchies like 会议纪要/2026/10 stay navigable.
    let label = node.name, leaf = node;
    if (!leaf.files.length && leaf.children.size === 1) {
      const next = [...leaf.children.values()][0];
      if (!next.files.length && next.children.size) { label += "/" + next.name; leaf = next; }
    }
    const isOpen = searching || expanded.includes(leaf.key);
    return <li key={leaf.key}>
      <button className="kw-branch" aria-expanded={isOpen}
        onContextMenu={grouping === "directory" ? event => context(event, actualDirectory(leaf.key)) : undefined}
        onClick={() => update(isOpen ? expanded.filter(k => k !== leaf.key) : [...expanded, leaf.key])}>
        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<Folder size={15} /><span>{label}</span>
      </button>
      {isOpen && <ul>
        {nameInput(actualDirectory(leaf.key))}
        {[...leaf.children.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true })).map(n => render(n, depth + 1))}
        {leaf.files.map(file => <li key={file.rel} onContextMenu={event => context(event, file.rel.split("/").slice(0, -1).join("/"), file.rel)} data-rel={file.rel} className={`kw-tree-file ${selected === file.rel ? "is-selected" : ""}`}>
          <FileText size={14} />
          <button onClick={() => onPreview(file)}>{file.title}</button>
        </li>)}
      </ul>}
    </li>;
  }
  return <div className="kw-tree" ref={rootRef}>
    <div className="kw-tree-tools"><span>{files.length} 篇文档</span><button disabled={searching} onClick={() => update([])}>全部收起</button></div>
    {ready && <ul aria-label="知识目录树">{[...roots.children.values()].map(n => render(n, 0))}</ul>}
    {!files.length && <p className="kw-empty-small">{searching ? "没有找到相关内容" : "这里还没有文档"}</p>}
    {grouping !== "directory" && creation && nameInput(creation.directory)}
    {menu && <DocumentContextMenu target={menu} href={openUrl(menu.file ?? menu.directory)} ignis={!!ignis} onClose={() => setMenu(null)} onCreate={kind => {
      setCreation({ kind, directory: menu.directory });
      const keys: string[] = [];
      let key = "";
      for (const part of directoryLabel(menu.directory).split("/")) { key += `/${part}`; keys.push(key); }
      update([...new Set([...expanded, ...keys])]);
    }} />}
  </div>;
}
