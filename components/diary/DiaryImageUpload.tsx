"use client";

import { useEffect, useRef, useState, type RefObject, type ReactNode } from "react";
import type { LiveMarkdownEditorHandle } from "@/components/ui/LiveMarkdownEditor";

export default function DiaryImageUpload({ date, value, busy, onChange, onBusyChange, children, className, editorRef }: {
  date: string;
  value: string;
  busy: boolean;
  onChange: (value: string) => void;
  onBusyChange: (busy: boolean) => void;
  children: ReactNode;
  className?: string;
  editorRef: RefObject<LiveMarkdownEditorHandle | null>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => () => { pending.current?.abort(); }, []);

  async function upload(files: File[]) {
    if (!files.length || busy || pending.current) return;
    setError(null);
    for (const file of files) {
      if (!/^image\/(jpeg|png|webp|gif|heic|heif)$/.test(file.type) || !file.size || file.size > 10 * 1024 * 1024) {
        setError(`${file.name}：请选择不超过 10MB 的 JPG、PNG、WebP、GIF 或 HEIC 图片。`);
        return;
      }
    }
    const controller = new AbortController();
    pending.current = controller;
    const position = editorRef.current?.selectionStart ?? value.length;
    let links = "";
    setUploading(true);
    onBusyChange(true);
    try {
      for (const file of files) {
        const form = new FormData();
        form.set("date", date);
        form.set("file", file);
        const response = await fetch("/api/diary/media", { method: "POST", body: form, signal: controller.signal });
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(result.error ?? `${file.name}：上传失败`);
        links += `\n\n![[${result.path}]]\n\n`;
        onChange(value.slice(0, position) + links + value.slice(position));
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "图片上传失败，请重试。");
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setUploading(false);
        onBusyChange(false);
      }
    }
  }

  return <div ref={container} className={className} onDragOver={(event) => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  }} onDrop={(event) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    void upload(Array.from(event.dataTransfer.files));
  }}>
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <input ref={input} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif"
        aria-label="上传日记图片" className="hidden" disabled={busy || uploading}
        onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void upload(files); }} />
      <button type="button" disabled={busy || uploading} onClick={() => input.current?.click()}
        className="rounded-full bg-[var(--muted)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-strong)] disabled:opacity-40">
        {uploading ? "上传中…" : "上传图片"}
      </button>
      <span className="text-xs text-[var(--muted-foreground)]">也可拖入多张图片，每张不超过 10MB。插入后请保存日记。</span>
    </div>
    {error && <p role="alert" className="mb-2 text-xs text-red-600">{error}</p>}
    <div className="flex min-h-0 flex-1 flex-col">{children}</div>
  </div>;
}
