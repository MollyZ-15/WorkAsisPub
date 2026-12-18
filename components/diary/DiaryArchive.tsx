"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import clsx from "clsx";
import ReviewMarkdown from "@/components/review/ReviewMarkdown";
import DiaryImageUpload from "@/components/diary/DiaryImageUpload";
import LiveMarkdownEditor, { type LiveMarkdownEditorHandle } from "@/components/ui/LiveMarkdownEditor";
import EditorBridge, { type EmbeddedEditorProps } from "@/components/timeline/EditorBridge";
import { handwrittenDraft, needsTemplateSeed } from "@/lib/diary/notes";

const fetcher = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`请求失败: ${response.status}`);
  return response.json();
};

export default function DiaryArchive({ initialDate, initialEdit = false, embedded = false, control, onBusyChange }: { initialDate: string; initialEdit?: boolean } & EmbeddedEditorProps) {
  const editorRef = useRef<LiveMarkdownEditorHandle>(null);
  const writing = useRef(false);
  const router = useRouter();
  const { mutate: globalMutate } = useSWRConfig();
  const [date, setDate] = useState(initialDate);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [originalNotes, setOriginalNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingEdit, setPendingEdit] = useState(initialEdit);
  const [seed, setSeed] = useState("");
  const [opened, setOpened] = useState(false);
  const [tpl, setTpl] = useState<string | null>(null);
  const template = useSWR<{ content: string }>("/api/diary/template", fetcher);
  const diaryDirty = editing && editDraft !== seed;
  const templateDirty = tpl !== null && tpl !== template.data?.content;
  const canLeave = () => !saving && !writing.current && (!(diaryDirty || templateDirty) || window.confirm("放弃尚未保存的日记或模板修改？"));
  const archive = useSWR<{ items: { date: string; excerpt: string }[] }>(
    "/api/diary",
    fetcher,
  );
  const note = useSWR<{ date: string; notes: string }>(
    `/api/notes?date=${date}`,
    fetcher,
  );
  // Consume the edit intent once, only after the requested day's text is available.
  if ((pendingEdit || (!opened && !note.data?.notes.trim())) && note.data?.date === date && !note.error && (!needsTemplateSeed(note.data.notes) || template.data) && !saving) {
    const draft = handwrittenDraft(note.data.notes, template.data?.content ?? "");
    setOpened(true);
    setPendingEdit(false);
    setOriginalNotes(note.data.notes);
    setSeed(draft);
    setEditDraft(draft);
    setEditing(true);
  }
  const items = archive.data?.items ?? [];
  const years = [...new Set(items.map((item) => item.date.slice(0, 4)))]
    .sort()
    .reverse();

  const select = (next: string) => {
    if (!next || next === date || saving || writing.current) return;
    if (!canLeave()) return;
    setOpened(false);
    setTpl(null);
    setPendingEdit(false);
    setEditing(false);
    setDate(next);
    setError(null);
  };
  const save = async (deleting = false) => {
    if (saving || writing.current || !note.data || note.data.date !== date || (!editing && !deleting)) return;
    if (!deleting && !diaryDirty) return;
    if (deleting && !window.confirm(`删除 ${date} 的日记正文？此操作不可撤销，未保存的修改也会丢弃。习惯打卡和图片附件文件会保留。`)) return;
    writing.current = true;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/notes", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date, text: deleting ? "" : editDraft, originalNotes: editing ? originalNotes : note.data.notes }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? `${deleting ? "删除" : "保存"}失败: ${response.status}`);
      }
      router.refresh();
      // 小记影响今日鼓励的数据指纹,触发其 SWR 重新校验(指纹变则重新生成)
      void globalMutate("/api/encouragement");
      setOpened(true);
      setEditing(false);
      setEditDraft("");
      setOriginalNotes("");
      await note.mutate(await response.json(), { revalidate: false });
      await archive.mutate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败，请重试");
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };

  const saveTemplate = async () => {
    if (saving || writing.current || tpl === null) return;
    writing.current = true;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/diary/template", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: tpl }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "模板保存失败，请重试");
      await template.mutate(body, { revalidate: false });
      setTpl(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "模板保存失败，请重试");
    } finally { writing.current = false; setSaving(false); }
  };

  return (
    <div className="w-full">
      <EditorBridge control={control} onBusyChange={onBusyChange} busy={saving}
        isDirty={() => diaryDirty || templateDirty}
        canLeave={canLeave}
        startEdit={() => { if (!saving && !writing.current && !editing) setPendingEdit(true); }} />
      {!embedded && <><header className="mb-4 flex items-center justify-between gap-3">
        <h1 className="text-[22px] font-extrabold">日记归档</h1>
        <Link
          href="/timeline"
          className="text-xs font-semibold text-[var(--primary-strong)]"
        >
          查看复盘
        </Link>
      </header>
      <p className="mb-4 text-xs text-[var(--muted-foreground)]">
        一天一篇，直接编辑原文。按年、月、日翻阅生活小记。
      </p></>}
      <div className="flex flex-col gap-4 md:flex-row">
        {!embedded && <aside
          className="max-h-72 overflow-y-auto rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 md:max-h-[70vh] md:w-64 md:flex-none"
          aria-label="日记日期归档"
        >
          {archive.error ? (
            <p role="alert" className="text-xs text-red-600">
              归档加载失败，请刷新重试。
            </p>
          ) : !archive.data ? (
            <p className="text-xs">加载中…</p>
          ) : !items.length ? (
            <p className="text-xs text-[var(--muted-foreground)]">
              写下第一篇小记后会出现在这里。
            </p>
          ) : (
            years.map((year) => {
              const entries = items.filter((item) =>
                item.date.startsWith(year),
              );
              const months = [
                ...new Set(entries.map((item) => item.date.slice(0, 7))),
              ];
              return (
                <details
                  key={year}
                  open={year === date.slice(0, 4)}
                  className="mb-3"
                >
                  <summary className="cursor-pointer text-sm font-bold">
                    {year} 年
                  </summary>
                  {months.map((month) => (
                    <details
                      key={month}
                      open={month === date.slice(0, 7)}
                      className="ml-2 mt-2"
                    >
                      <summary className="cursor-pointer text-xs font-semibold text-[var(--muted-foreground)]">
                        {Number(month.slice(5))} 月
                      </summary>
                      {entries
                        .filter((item) => item.date.startsWith(month))
                        .map((item) => (
                          <button
                            key={item.date}
                            type="button"
                            disabled={saving}
                            onClick={() => select(item.date)}
                            aria-current={
                              date === item.date ? "date" : undefined
                            }
                            className={clsx(
                              "mt-2 block w-full rounded-[10px] border px-3 py-2 text-left disabled:opacity-40",
                              date === item.date
                                ? "border-[var(--primary)] bg-[var(--muted)]"
                                : "border-[var(--border)]",
                            )}
                          >
                            <span className="block text-xs font-semibold">
                              {item.date}
                            </span>
                            <span className="block truncate text-[11px] text-[var(--muted-foreground)]">
                              {item.excerpt}
                            </span>
                          </button>
                        ))}
                    </details>
                  ))}
                </details>
              );
            })
          )}
        </aside>}
        <section className={embedded ? "min-w-0 flex-1" : "min-w-0 flex-1 rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4"}>
          {!embedded && <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold">{date} · 生活小记</h2>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
            <label className="text-xs text-[var(--muted-foreground)]">
              选择日期{" "}
              <input
                type="date"
                value={date}
                disabled={saving}
                onChange={(event) => select(event.target.value)}
                className="max-w-full rounded-lg border border-[var(--border)] bg-[var(--background)] p-1.5"
              />
            </label>
            </div>
          </div>}
          {template.error && <p role="alert" className="mb-2 text-xs text-red-600">日记模板加载失败，请刷新重试。模板仅支持 ### 及以下标题。</p>}
          {note.error ? (
            <p role="alert" className="text-xs text-red-600">
              小记加载失败，请刷新重试。
            </p>
          ) : !note.data ? (
            <p className="text-xs">加载中…</p>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-end gap-2 whitespace-nowrap">
              {editing ? (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      if (diaryDirty && !window.confirm("放弃尚未保存的原文修改？")) return;
                      setEditing(false);
                      setError(null);
                    }}
                    className="rounded-full px-4 py-1.5 text-xs font-semibold text-[var(--muted-foreground)]"
                  >
                    取消编辑
                  </button>
                  <button
                    type="button"
                    disabled={saving || !diaryDirty}
                    onClick={() => void save()}
                    className="rounded-full bg-[var(--primary)] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    {saving ? "保存中…" : "保存修改"}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                    disabled={saving || (needsTemplateSeed(note.data.notes) && !template.data)}
                    onClick={() => {
                      setOriginalNotes(note.data!.notes);
                      const draft = handwrittenDraft(note.data!.notes, template.data?.content ?? "");
                      setSeed(draft);
                      setEditDraft(draft);
                    setEditing(true);
                    setError(null);
                  }}
                  className="rounded-full bg-[var(--muted)] px-4 py-2 text-xs font-semibold text-[var(--primary-strong)] disabled:opacity-40"
                >
                  编辑
                </button>
              )}
              {(editing ? originalNotes : note.data.notes).trim() && (
                <button type="button" disabled={saving} onClick={() => void save(true)}
                  className="rounded-full bg-[var(--muted)] px-4 py-2 text-xs font-semibold text-[var(--primary-strong)] disabled:opacity-40">
                  删除
                </button>
              )}
              <button type="button" disabled={saving || !template.data} onClick={() => setTpl(tpl ?? template.data!.content)} className="rounded-full bg-[var(--muted)] px-4 py-2 text-xs font-semibold text-[var(--primary-strong)] disabled:opacity-40">改模板</button>
              </div>
              {tpl !== null && <div className="mb-3">
                <div className="mb-2 flex flex-wrap items-center justify-end gap-2">
                  <button type="button" disabled={saving} onClick={() => { if (!templateDirty || window.confirm("放弃尚未保存的模板修改？")) setTpl(null); }} className="rounded-full bg-[var(--muted)] px-4 py-2 text-xs font-semibold text-[var(--primary-strong)] disabled:opacity-40">取消修改</button>
                  <button type="button" disabled={saving || !templateDirty || !tpl.trim()} onClick={() => void saveTemplate()} className="rounded-full bg-[var(--primary)] px-3 py-1.5 text-xs text-white disabled:opacity-40">保存模板</button>
                </div>
                <label htmlFor="diary-template" className="text-xs text-[var(--muted-foreground)]">日记模板（仅支持 ### 及以下标题；用于下次新建，不替换当前正文）</label>
                <textarea id="diary-template" value={tpl} disabled={saving} onChange={event => setTpl(event.target.value)} rows={8} className="mt-2 w-full rounded-lg border border-[var(--border)] p-3 text-sm" />
              </div>}
              {!editing && <div className="mb-5">
                <ReviewMarkdown content={note.data.notes || "这一天还没有小记。"} diaryDate={date} />
              </div>}
               {editing && <>
               <label htmlFor="diary-edit" className="sr-only">编辑原文</label>
              <DiaryImageUpload key={date} date={date} value={editDraft} busy={saving} onChange={setEditDraft} onBusyChange={(busy) => { writing.current = busy; setSaving(busy); }} editorRef={editorRef}>
              <LiveMarkdownEditor
                editorRef={editorRef}
                autoFocus
                diaryDate={date}
                id="diary-edit"
                rows={16}
                value={editDraft}
                disabled={saving}
                onChange={setEditDraft}
                placeholder="编辑这一天的生活小记…"
                className="w-full"
              />
              </DiaryImageUpload>
              </>}
              {error && <p role="alert" className="mt-2 text-xs text-red-600">{error}</p>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
