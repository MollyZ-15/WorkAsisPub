"use client";

import { openIgnis } from "@/lib/work/learning/editor";
import { useEffect, useRef } from "react";

export type DocumentMenuTarget = { x: number; y: number; directory: string; file?: string; trigger?: HTMLElement };

export default function DocumentContextMenu({ target, href, ignis, onClose, onCreate }: {
  target: DocumentMenuTarget; href: string | null; ignis: boolean;
  onClose: () => void; onCreate?: (kind: "note" | "folder") => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (target.trigger) {
      const first = menu.current?.querySelector<HTMLElement>("a, button");
      (first ?? menu.current)?.focus();
    }
  }, [target]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        target.trigger?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("mousedown", onClose);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", onClose);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("keydown", key);
    };
  }, [onClose, target.trigger]);
  return <div ref={menu} role="menu" aria-label="文档操作" tabIndex={-1} className="fixed z-50 w-44 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 shadow-lg"
    style={{ left: Math.max(0, Math.min(target.x, window.innerWidth - 190)), top: Math.max(0, Math.min(target.y, window.innerHeight - 150)) }}
    onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.preventDefault()}>
    {href ? <a role="menuitem" className="block rounded-lg px-3 py-1.5 text-xs hover:bg-[var(--muted)]" href={href}
      target={ignis ? "workasis-obsidian" : undefined} onClick={event => { if (ignis) openIgnis(event); onClose(); }}>{ignis ? "在 Ignis 中打开" : "在 Obsidian 中打开"}</a>
      : <span role="menuitem" aria-disabled="true" className="block px-3 py-1.5 text-xs text-[var(--muted-foreground)]">文档未保存或编辑器未配置</span>}
    {onCreate && ([ ["note", "新建文档"], ["folder", "新建文件夹"] ] as const).map(([kind, label]) =>
      <button key={kind} type="button" role="menuitem" className="block w-full rounded-lg px-3 py-1.5 text-left text-xs hover:bg-[var(--muted)]"
        onClick={() => { onCreate(kind); onClose(); }}>{label}</button>)}
  </div>;
}
