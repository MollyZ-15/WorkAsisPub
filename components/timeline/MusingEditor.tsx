"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import clsx from "clsx";
import { Pencil, Check, X, Trash2 } from "lucide-react";
import EditorBridge, { type EmbeddedEditorProps } from "./EditorBridge";
import LiveMarkdownEditor, { type LiveMarkdownEditorHandle } from "@/components/ui/LiveMarkdownEditor";
import ReviewMarkdown from "@/components/review/ReviewMarkdown";

const fetcher = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error("加载失败");
  return response.json();
};

const iconButton =
  "inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--primary)] disabled:opacity-40";

/**
 * 随想编辑器:与日记一致——默认阅读视图,点编辑进入 LiveMarkdownEditor。
 * 显式保存/取消,删除清空正文。本地只读镜像时禁用编辑。
 */
export default function MusingEditor({
  rel,
  initialEdit = false,
  actionsTarget,
  control,
  onBusyChange,
}: {
  rel: string;
  initialEdit?: boolean;
  actionsTarget?: HTMLElement | null;
} & EmbeddedEditorProps) {
  const { data, error, mutate } = useSWR<{ rel: string; content: string; readOnly?: boolean }>(
    `/api/musings?rel=${encodeURIComponent(rel)}`,
    fetcher,
  );
  const [text, setText] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const editorRef = useRef<LiveMarkdownEditorHandle>(null);
  const dirty = editing && text !== null && draft !== text;
  const readOnly = data?.readOnly ?? false;

  if (data && text === null) {
    setText(data.content);
    if (initialEdit && !data.readOnly) {
      setDraft(data.content);
      setEditing(true);
    }
  }

  const startEdit = () => {
    if (readOnly || saving || text === null) return;
    setDraft(text);
    setSaveError(null);
    setEditing(true);
  };

  const cancelEdit = () => {
    if (dirty && !window.confirm("放弃尚未保存的修改？")) return;
    setEditing(false);
    setSaveError(null);
  };

  const persist = async (next: string, deleting = false) => {
    if (saving || readOnly) return;
    if (deleting && !window.confirm(`删除这篇随想的全部正文？此操作不可撤销。`)) return;
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch("/api/musings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rel, text: next }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? `${deleting ? "删除" : "保存"}失败: ${response.status}`);
      }
      setText(next);
      setEditing(false);
      await mutate({ rel, content: next, readOnly }, { revalidate: false });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "操作失败,请重试");
    } finally {
      setSaving(false);
    }
  };

  const actions = (
    <>
      {readOnly && <span className="text-[11px] text-[var(--muted-foreground)]" title="只读镜像，请在服务器编辑">只读</span>}
      {text !== null && !error && (
        <>
          {editing ? (
            <>
              <button type="button" aria-label="取消编辑" title="取消编辑" disabled={saving}
                onClick={cancelEdit} className={iconButton}>
                <X size={16} />
              </button>
              <button type="button" aria-label="保存修改" title={saving ? "保存中…" : "保存修改"} disabled={saving || !dirty}
                onClick={() => void persist(draft)}
                className={clsx(iconButton, "text-[var(--primary)] hover:bg-[var(--primary)] hover:text-white")}>
                <Check size={16} />
              </button>
            </>
          ) : (
            <button type="button" aria-label="编辑" title={readOnly ? "只读镜像，请在服务器编辑" : "编辑"}
              disabled={readOnly || saving} onClick={startEdit} className={iconButton}>
              <Pencil size={16} />
            </button>
          )}
          {(text.trim() || (editing && draft.trim())) && (
            <button type="button" aria-label="删除正文" title="删除正文" disabled={readOnly || saving}
              onClick={() => void persist("", true)}
              className={clsx(iconButton, "hover:text-[#E05B8A]")}>
              <Trash2 size={16} />
            </button>
          )}
        </>
      )}
    </>
  );

  return (
    <div className="flex min-h-[300px] flex-col">
      <EditorBridge
        control={control}
        onBusyChange={onBusyChange}
        busy={saving}
        canLeave={() => !dirty || window.confirm("放弃尚未保存的修改？")}
        isDirty={() => dirty}
        startEdit={startEdit}
      />
      {actionsTarget ? createPortal(actions, actionsTarget) : (
        <div className="mb-2 flex items-center justify-end gap-1" role="group" aria-label="笔记操作">{actions}</div>
      )}
      {saveError && <p role="alert" className="mb-2 text-xs text-[#E05B8A]">{saveError}</p>}
      {error ? (
        <p role="alert" className="text-xs text-red-600">
          随想加载失败,请刷新重试。
        </p>
      ) : text === null ? (
        <p className="text-xs text-[var(--muted-foreground)]">加载中…</p>
      ) : editing ? (
        <LiveMarkdownEditor
          editorRef={editorRef}
          autoFocus
          disabled={saving}
          value={draft}
          onChange={setDraft}
          rows={18}
          aria-label="随想正文"
          placeholder="写点什么…markdown 保存后与 Obsidian 同步"
          className="w-full bg-[var(--muted)] px-3 py-2 text-[13px] leading-relaxed"
        />
      ) : (
        <div
          role="region"
          aria-label="随想正文"
          className="min-h-[300px] w-full flex-1 px-3 py-2 text-[13px] leading-relaxed"
        >
          {text.trim() ? (
            <ReviewMarkdown content={text} noteRel={rel} />
          ) : (
            <p className="text-[var(--muted-foreground)]">暂无正文，点击编辑开始记录。</p>
          )}
        </div>
      )}
    </div>
  );
}
