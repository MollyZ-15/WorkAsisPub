"use client";

import { useRef, useState } from "react";
import useSWR from "swr";
import LiveMarkdownEditor, { type LiveMarkdownEditorHandle } from "@/components/ui/LiveMarkdownEditor";
import type { Domain } from "@/lib/mode";

interface MediaItem { path: string; url: string; name: string }

export default function ReviewContentEditor({ id, content, busy, onChange, run, domain = "life" }: {
  id: string;
  content: string;
  busy: boolean;
  onChange: (content: string) => void;
  run: (action: () => Promise<void>) => Promise<void>;
  /** 图片附件是 life-only(work-life-parity §5):work 域不出图片入口。 */
  domain?: Domain;
}) {
  const editor = useRef<LiveMarkdownEditorHandle>(null);
  const input = useRef<HTMLInputElement>(null);
  const uploading = useRef(false);
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState("");
  const media = useSWR<{ items: MediaItem[] }>(picker && domain === "life" ? `/api/review/media?id=${id}` : null, async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("图片加载失败");
    return response.json();
  });

  function insert(path: string) {
    const position = editor.current?.selectionStart ?? content.length;
    const snippet = `\n\n![[${path}]]\n\n`;
    onChange(content.slice(0, position) + snippet + content.slice(position));
  }

  async function upload(files: File[]) {
    if (!files.length || busy || uploading.current) return;
    uploading.current = true;
    const position = editor.current?.selectionStart ?? content.length;
    let links = "";
    try {
      await run(async () => {
        for (const file of files) {
          if (!/^image\/(jpeg|png|webp|gif|heic|heif)$/.test(file.type)) throw new Error(`${file.name}: 请选择 JPG、PNG、WebP、GIF 或 HEIC 图片`);
          if (file.size === 0 || file.size > 10 * 1024 * 1024) throw new Error(`${file.name}: 图片不能为空且不能超过 10MB`);
          const form = new FormData();
          form.set("id", id);
          form.set("file", file);
          const response = await fetch("/api/review/media", { method: "POST", body: form });
          const item = await response.json() as MediaItem & { error?: string };
          if (!response.ok) throw new Error(item.error ?? `${file.name}: 上传失败`);
          links += `\n\n![[${item.path}]]\n\n`;
          onChange(content.slice(0, position) + links + content.slice(position));
        }
        void media.mutate();
      });
    } finally {
      uploading.current = false;
    }
  }

  return <div onDragOver={(event) => {
    if (event.dataTransfer.types.includes("Files") && domain === "life") event.preventDefault();
  }} onDrop={(event) => {
    if (!event.dataTransfer.files.length || domain !== "life") return;
    event.preventDefault();
    void upload(Array.from(event.dataTransfer.files));
  }}>
    {domain === "life" && (
    <div className="mb-2 flex flex-wrap gap-2">
      <input ref={input} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif" className="hidden" aria-label="上传复盘图片" disabled={busy}
        onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void upload(files); }} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className="rounded-full bg-[var(--muted)] px-3 py-1.5 text-xs font-semibold disabled:opacity-40">上传图片</button>
      <button type="button" disabled={busy} aria-expanded={picker} onClick={() => setPicker(!picker)} className="rounded-full bg-[var(--muted)] px-3 py-1.5 text-xs font-semibold disabled:opacity-40">从已有图片选用</button>
    </div>
    )}
    {domain === "life" && (
    <p className="mb-2 text-xs text-[var(--muted-foreground)]">可拖入多张图片，每张不超过 10MB。新图片仅存为复盘附件；选用已有图片不复制、不修改原记录。插入后请保存复盘。</p>
    )}
    {picker && <section aria-label="已有图片" className="mb-3 rounded-lg border border-[var(--border)] p-3">
      <input aria-label="搜索已有图片" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="按文件名或路径搜索" className="mb-2 w-full rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-sm" />
      {media.error ? <p role="alert">图片加载失败。<button type="button" onClick={() => void media.mutate()}>重试</button></p>
        : !media.data ? <p className="text-xs">加载中...</p>
        : <div className="grid max-h-72 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
          {media.data.items.filter((item) => item.path.toLowerCase().includes(search.toLowerCase())).map((item) =>
            <button key={item.path} type="button" disabled={busy} title={item.path} onClick={() => { insert(item.path); setPicker(false); }} className="min-w-0 rounded-lg border border-[var(--border)] p-1 text-left disabled:opacity-40">
              <img src={item.url} alt={item.name} loading="lazy" className="h-24 w-full rounded object-cover" />
              <span className="block truncate p-1 text-xs">{item.name}</span>
            </button>)}
          {!media.data.items.some((item) => item.path.toLowerCase().includes(search.toLowerCase())) && <p className="col-span-full text-xs text-[var(--muted-foreground)]">暂无匹配图片，可先上传。已有小记、打卡及复盘附件均可选用。</p>}
        </div>}
    </section>}
    <LiveMarkdownEditor editorRef={editor} reviewId={id} aria-label="复盘正文" disabled={busy} value={content} onChange={onChange}
      rows={Math.max(14, content.split("\n").length + 2)}
      className="w-full" />
  </div>;
}
