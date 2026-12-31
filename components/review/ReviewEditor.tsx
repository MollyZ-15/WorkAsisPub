"use client";

import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import dayjs from "dayjs";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { fullWeekForFragment, reviewPeriodId, reviewWeekDates, type ReviewKind } from "@/lib/review/period";
import ReviewArchive from "./ReviewArchive";
import { consumeReviewGeneration, ReviewGenerationError } from "@/lib/review/generation-stream";
import ReviewMarkdown from "./ReviewMarkdown";
import ReviewContentEditor from "./ReviewContentEditor";
import EditorBridge, { type EmbeddedEditorProps } from "@/components/timeline/EditorBridge";
import type { Domain } from "@/lib/mode";

interface ReviewResponse {
  id: string;
  kind: ReviewKind;
  status: "none" | "draft" | "confirmed";
  draft: string | null;
  confirmed: string | null;
  suggestion: string | null;
  template: string;
  draftUpdatedAt?: string | null;
  generationPending?: boolean;
  suggestionPending?: boolean;
  suggestionStatus?: "queued" | "running" | "done" | "failed";
  generationRunId?: string;
  generationRunOwner?: "manual" | "background";
}

interface HistoryItem {
  id: string;
  kind: ReviewKind;
  excerpt: string;
}

const fetcher = <T,>(url: string): Promise<T> =>
  fetch(url).then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json() as Promise<T>;
  });

const STATUS_TEXT = {
  none: "未开始",
  draft: "✦ AI 初稿待确认",
  confirmed: "已完成",
} as const;

export default function ReviewEditor({
  initialId,
  initialKind,
  initialEdit = false,
  embedded = false,
  control,
  onBusyChange,
  domain = "life",
}: {
  initialId: string;
  initialKind: ReviewKind;
  initialEdit?: boolean;
  /** 复盘归属的域(work-life-parity D4);缺省 life。 */
  domain?: Domain;
} & EmbeddedEditorProps) {
  const [{ id, kind }, setPeriod] = useState({ id: initialId, kind: initialKind });
  const completeWeek = kind === "week" ? fullWeekForFragment(id) : null;
  const anchor = kind === "week"
    ? reviewWeekDates(id)[0]
    : kind === "year" ? `${id}-01-15` : `${id}-15`;

  const {
    data,
    error: loadError,
    mutate,
  } = useSWR<ReviewResponse>(`/api/review?id=${id}&domain=${domain}`, fetcher, {
    refreshInterval: current => current?.generationPending || current?.suggestionPending ? 1500 : 0,
  });
  const history = useSWR<{ items: HistoryItem[] }>(
    `/api/review/history?domain=${domain}`,
    fetcher,
  );

  const [text, setText] = useState<string | null>(null); // 编辑中的草稿
  const [tplOpen, setTplOpen] = useState(false);
  const [tpl, setTpl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingEdit, setPendingEdit] = useState(initialEdit);
  const [readOnly, setReadOnly] = useState(embedded);
  const [generationPreview, setGenerationPreview] = useState<string | null>(null);
  const [generationStage, setGenerationStage] = useState("正在整理复盘资料…");
  const [generationOwner, setGenerationOwner] = useState<"manual" | "background">("manual");
  const [canStopGeneration, setCanStopGeneration] = useState(false);
  const generationRunId = useRef<string | null>(null);
  const readerAbort = useRef<AbortController | null>(null);
  const lastAttachedId = useRef<string | null>(null);
  useEffect(() => () => { readerAbort.current?.abort(); }, []);
  const writing = useRef(false);
  if (pendingEdit && data && !loadError) {
    setPendingEdit(false);
    setText(data.confirmed ?? data.draft ?? "");
    setReadOnly(false);
  }

  const canLeave = () =>
    ((text === null || text === (data?.confirmed ?? data?.draft ?? "")) &&
      (tpl === null || tpl === data?.template)) ||
    window.confirm("离开会丢失未保存的修改，继续吗？");

  const shift = (dir: -1 | 1) => {
    if (!canLeave()) return;
    const date = kind === "week"
      ? dayjs(reviewWeekDates(completeWeek ?? id)[0]).add(dir, "week")
      : dayjs(anchor).add(dir, kind);
    setPeriod({ kind, id: reviewPeriodId(kind, date.format("YYYY-MM-DD")) });
    setText(null);
    setTplOpen(false);
    setTpl(null);
    setError(null);
  };

  const run = async (fn: () => Promise<void>) => {
    if (busy || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败,请重试");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const stopGeneration = async () => {
    const runId = generationRunId.current;
    if (!runId || generationOwner !== "manual") return;
    setCanStopGeneration(false);
    try {
      const res = await fetch("/api/review/generate", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, domain, action: "cancel", runId }),
      });
      if (!res.ok) throw new Error("生成任务可能已结束，请刷新查看草稿");
      setGenerationStage("正在停止生成…");
    } catch (error) {
      setError(error instanceof Error ? error.message : "停止失败");
      setCanStopGeneration(true);
    }
  };
  const generate = (resumeId?: string) =>
    run(async () => {
      setGenerationPreview("");
      setGenerationStage("正在整理复盘资料…");
      setGenerationOwner(resumeId ? data?.generationRunOwner ?? "manual" : "manual");
      setCanStopGeneration(false);
      generationRunId.current = resumeId ?? null;
      const abort = new AbortController();
      readerAbort.current = abort;
      let typed = false;
      let acc = "";
      let provisional = "";
      let target = "";
      let visible = "";
      let frame: number | undefined;
      let frameStart: number | undefined;
      let caughtUp: (() => void) | undefined;
      const animate = typeof requestAnimationFrame !== "undefined" &&
        !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

      const paint = (now: number) => {
        frame = undefined;
        frameStart ??= now;
        const remaining = Array.from(target.slice(visible.length));
        // Show small deltas one character at a time, and catch up quickly after a burst.
        const framesLeft = Math.max(1, Math.ceil((160 - (now - frameStart)) / 16));
        visible += remaining.slice(0, Math.ceil(remaining.length / framesLeft)).join("");
        setGenerationPreview(visible);
        if (visible !== target) frame = requestAnimationFrame(paint);
        else caughtUp?.();
      };
      const updatePreview = (isModelText: boolean) => {
        target = provisional ? `${acc}${acc && !typed ? "\n" : ""}${provisional}` : acc;
        if (!animate || (!isModelText && frame === undefined)) {
          visible = target;
          setGenerationPreview(visible);
          return;
        }
        if (!target.startsWith(visible)) {
          // A validation replacement discards provisional text that has already appeared.
          visible = acc;
          setGenerationPreview(visible);
        }
        if (frame === undefined && visible !== target) {
          frameStart = undefined;
          frame = requestAnimationFrame(paint);
        }
      };
      try {
        const open = async (resume?: string) => {
          const res = await fetch("/api/review/generate", {
            method: "POST",
            headers: { "content-type": "application/json", accept: "text/event-stream", "x-workasis-stream": "1" },
            body: JSON.stringify({ id, domain, ...(resume ? { action: "resume", runId: resume } : {}) }),
            signal: abort.signal,
          });
          if (!res.ok) {
            const json = (await res.json().catch(() => null)) as { error?: string } | null;
            if (resume) throw new ReviewGenerationError(json?.error ?? "生成任务已结束", true);
            throw new Error(json?.error ?? `请求失败: ${res.status}`);
          }
          typed = res.headers.get("x-workasis-stream") === "1";
          const runId = res.headers.get("x-workasis-review-run");
          const owner = res.headers.get("x-workasis-review-owner") === "background" ? "background" : "manual";
          if (runId) {
            generationRunId.current = runId;
            lastAttachedId.current = runId;
            setGenerationOwner(owner);
            setCanStopGeneration(owner === "manual");
          }
          return res;
        };
        const consume = (res: Response) => consumeReviewGeneration(res, chunk => {
          acc += chunk;
          provisional = "";
          updatePreview(false);
        }, delta => {
          // Typed text deltas already carry their boundary separator; legacy deltas do not.
          provisional = delta === null ? "" : provisional + delta;
          if (delta !== null) setGenerationStage("AI 正在写复盘 · 预览会随校验更新");
          updatePreview(delta !== null);
        }, {
          signal: abort.signal,
          onReplace: (replacement, stage) => {
            acc = replacement; provisional = "";
            if (stage === "repair") setGenerationStage("正在核对并修正当前段落…");
            updatePreview(false);
          },
          onActivity: activity => {
            const message = activity.phase === "output" ? "AI 正在写复盘 · 预览会随校验更新"
              : activity.event === "reasoning-delta" ? "AI 正在分析复盘资料…"
              : activity.phase === "tool" ? "AI 正在处理资料…"
              : activity.phase === "waiting" ? "等待模型继续输出…"
              : activity.phase === "connecting" || activity.phase === "queued" ? "正在连接 AI…"
              : activity.phase === "finished" ? "正在核对生成内容…" : "AI 正在分析复盘资料…";
            setGenerationStage(message);
          },
        });
        try {
          let result;
          try { result = await consume(await open(resumeId)); }
          catch (error) {
            const key = generationRunId.current;
            if (!(error instanceof ReviewGenerationError) || !error.transport || !key || abort.signal.aborted) throw error;
            setGenerationStage("连接中断，正在恢复生成…");
            result = await consume(await open(key));
          }
          if (frame !== undefined) {
            // A background tab may suspend animation frames. The editable draft must still open.
            await new Promise<void>((resolve) => {
              const timeout = setTimeout(resolve, 200);
              caughtUp = () => { clearTimeout(timeout); resolve(); };
            });
          }
          if (result !== undefined) {
            setText(result.content);
            await mutate((current) => current ? { ...current, status: "draft", draft: result.content, draftUpdatedAt: result.updatedAt, confirmed: null, suggestion: null } : current, { revalidate: false });
          } else {
            const fresh = await mutate(); // older servers still return plain text
            setText(fresh?.draft ?? acc);
          }
        } catch (error) {
          if (abort.signal.aborted) return;
          if (error instanceof ReviewGenerationError && error.transport) {
            // A dropped response does not necessarily mean server-side generation failed.
            try {
              const recovery = await fetch(`/api/review?id=${id}&domain=${domain}`, { signal: AbortSignal.timeout(5_000) });
              if (recovery.ok) {
                const fresh = await recovery.json() as ReviewResponse;
                const changed = fresh.draft !== data?.draft || (fresh.draftUpdatedAt != null && fresh.draftUpdatedAt !== data?.draftUpdatedAt);
                if (fresh.status === "draft" && fresh.draft != null && changed) {
                  setText(fresh.draft);
                  await mutate(fresh, { revalidate: false });
                  return;
                }
              }
            } catch { /* Preserve the received text and show the original interruption. */ }
          }
          // A failed attempt must not replace an existing draft with an incomplete one.
          if (!typed && acc.trim() && !editing.trim()) setText(acc);
          throw error;
        }
      } finally {
        if (frame !== undefined) cancelAnimationFrame(frame);
        generationRunId.current = null;
        readerAbort.current = null;
        setCanStopGeneration(false);
        setGenerationPreview(null);
      }
    });

  // After reload/period selection, join the already-running scoped task instead
  // of starting another model turn. Background ownership is never cancelled by UI.
  useEffect(() => {
    const key = data?.generationRunId;
    if (key && !busy && lastAttachedId.current !== key) {
      lastAttachedId.current = key;
      void generate(key);
    }
    // generation is intentionally triggered by run identity, not every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.generationRunId, busy]);

  const confirm = () =>
    run(async () => {
      const content = (text ?? data?.draft ?? "").trim();
      if (content === "") return;
      const res = await fetch("/api/review/confirm", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ id, content, domain }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(json?.error ?? `请求失败: ${res.status}`);
      }
      const result = await res.json() as { suggestionPending?: boolean };
      await mutate(current => current ? { ...current, status: "confirmed", confirmed: content, draft: null,
        suggestion: null, generationPending: false, suggestionPending: result.suggestionPending, suggestionStatus: result.suggestionPending ? "queued" : undefined } : current, { revalidate: false });
      setText(null);
      setReadOnly(true);
      void history.mutate();
    });

  const discard = () =>
    run(async () => {
      const res = await fetch(`/api/review?id=${id}&domain=${domain}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`丢弃失败: ${res.status}`);
      setText(null);
      await mutate();
    });

  const deleteReview = () =>
    run(async () => {
      const res = await fetch(`/api/review?id=${id}&scope=confirmed&domain=${domain}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`删除失败: ${res.status}`);
      setText(null);
      setReadOnly(false);
      await mutate((current) => current ? {
        ...current, status: "none", draft: null, confirmed: null, suggestion: null, generationPending: false, suggestionPending: false,
      } : current, { revalidate: false });
      // Deletion already succeeded. Update the shared archive cache without waiting on another request.
      await history.mutate((current) => current ? {
        ...current, items: current.items.filter((item) => item.id !== id),
      } : current, { revalidate: false });
    });

  const saveTemplate = () =>
    run(async () => {
      if (tpl === null) return;
      const res = await fetch("/api/review/template", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, content: tpl, domain }),
      });
      if (!res.ok) throw new Error(`保存失败: ${res.status}`);
      setTpl(null);
      setTplOpen(false);
      await mutate();
    });

  const status = data?.status ?? "none";
  const editing = text ?? data?.draft ?? "";

  return (
    <div className="flex w-full flex-col gap-4 md:flex-row">
      <EditorBridge control={control} onBusyChange={onBusyChange} busy={busy}
        isDirty={() => (text !== null && text !== (data?.confirmed ?? data?.draft ?? "")) || (tpl !== null && tpl !== data?.template)}
        canLeave={() => !busy && !writing.current && canLeave()}
        startEdit={() => { if (!busy && !writing.current && text === null) setPendingEdit(true); }} />
      <div className="min-w-0 flex-1">
        {!embedded && <><div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-[22px] font-extrabold">复盘</h1>
          <div className="ml-auto flex gap-1.5">
            {(["week", "month", "year"] as const).map((k) => (
              <button
                key={k}
                type="button"
                disabled={busy}
                aria-pressed={kind === k}
                onClick={() => {
                  if (k === kind || !canLeave()) return;
                  setPeriod({ kind: k, id: reviewPeriodId(k, anchor) });
                  setText(null);
                  setTplOpen(false);
                  setTpl(null);
                  setError(null);
                }}
                className={clsx(
                  "rounded-full px-3.5 py-1.5 text-xs font-semibold",
                  kind === k
                    ? "bg-[var(--primary)] text-white"
                    : "bg-[var(--muted)] text-[var(--muted-foreground)]",
                )}
              >
                {k === "week" ? "周" : k === "month" ? "月" : "年"}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-3 flex items-center justify-between">
          <button
            type="button"
            disabled={busy}
            onClick={() => shift(-1)}
            aria-label="上一期"
            className="p-1"
          >
            <ChevronLeft size={16} />
          </button>
          <span className="flex items-center gap-2 text-sm font-bold">
            {id}
            <span
              className={clsx(
                "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                status === "confirmed"
                  ? "bg-green-100 text-green-700"
                  : status === "draft"
                    ? "bg-amber-100 text-amber-700"
                    : "bg-[var(--muted)] text-[var(--muted-foreground)]",
              )}
            >
              {data?.generationPending ? "AI 初稿生成中…" : STATUS_TEXT[status]}
            </span>
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => shift(1)}
            aria-label="下一期"
            className="p-1"
          >
            <ChevronRight size={16} />
          </button>
        </div></>}

        {error !== null && (
          <p role="alert" className="mb-3 rounded-[10px] bg-red-50 px-3 py-2 text-xs text-red-600">
            {error}
          </p>
        )}

        {loadError ? (
          <p role="alert" className="text-sm text-red-600">
            复盘加载失败，请刷新重试。
          </p>
        ) : !data ? (
          <p className="text-sm text-[var(--muted-foreground)]">加载中…</p>
        ) : (
          <section className={embedded ? "min-w-0" : "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4"}>
            <div className="mb-4 flex flex-wrap items-center justify-end gap-2 whitespace-nowrap">
              {embedded && <span aria-label="复盘状态" className={clsx("mr-auto rounded-full px-2 py-0.5 text-[11px] font-semibold", status === "confirmed" ? "bg-green-100 text-green-700" : status === "draft" ? "bg-amber-100 text-amber-700" : "bg-[var(--muted)] text-[var(--muted-foreground)]")}>{data?.generationPending ? "AI 初稿生成中…" : STATUS_TEXT[status]}</span>}
              {(embedded ? readOnly : status === "confirmed" && text === null) ? <>
              <button type="button" disabled={busy} onClick={() => { setText(data.confirmed ?? data.draft ?? ""); setReadOnly(false); }}
                className="rounded-full bg-[var(--muted)] px-4 py-2 text-xs font-semibold text-[var(--primary-strong)] disabled:opacity-40">
                编辑
              </button>
               {status === "confirmed" && <button type="button" disabled={busy} onClick={() => {
                if (window.confirm("删除这份复盘？独立复盘文件及相关建议将一并删除，此操作无法撤销。")) void deleteReview();
              }} className="rounded-full bg-[var(--muted)] px-4 py-2 text-xs font-semibold text-[var(--primary-strong)] disabled:opacity-40">
                删除
               </button>}
              </> : <>
              {status === "none" && text === null && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setText("")}
                  className="rounded-full bg-[var(--primary)] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                >
                  直接手写
                </button>
              )}
              {status !== "confirmed" && !completeWeek && <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (
                    editing.trim() &&
                    !window.confirm("重新生成会替换当前草稿，继续吗？")
                  )
                    return;
                  void generate();
                }}
                className="rounded-full bg-[var(--muted)] px-4 py-1.5 text-xs font-semibold text-[var(--foreground)] disabled:opacity-40"
              >
                {busy
                  ? "处理中…"
                  : status === "draft"
                    ? "让 AI 重写"
                    : "生成初稿"}
              </button>}
              {(status === "draft" || text !== null) && (
                <button
                  type="button"
                  disabled={busy || editing.trim() === ""}
                  onClick={() => void confirm()}
                  className="rounded-full bg-[var(--primary)] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                >
                  {status === "confirmed" ? "保存修改" : "确认保存"}
                </button>
              )}
               {text !== null && (
                <button type="button" disabled={busy} onClick={() => {
                    if (canLeave()) { setText(null); setTpl(null); setTplOpen(false); setReadOnly(true); }
                }} className="rounded-full px-4 py-1.5 text-xs font-semibold text-[var(--muted-foreground)]">
                  取消编辑
                </button>
              )}
              {status === "draft" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("丢弃当前草稿及未保存的修改？此操作无法撤销。")) {
                      void discard();
                    }
                  }}
                  className="rounded-full px-4 py-1.5 text-xs font-semibold text-red-600 disabled:opacity-40"
                >
                  丢弃草稿
                </button>
              )}
              </>}
              <button
                type="button"
                disabled={busy}
                aria-expanded={tplOpen}
                aria-controls={`review-template-${id}`}
                onClick={() => {
                  setTplOpen((v) => !v);
                   if (tpl === null) setTpl(data?.template ?? null);
                }}
                className="rounded-full bg-[var(--muted)] px-4 py-2 text-xs font-semibold text-[var(--primary-strong)] disabled:opacity-40"
              >
                改模板
               </button>
            </div>
            {tplOpen && (
              <div id={`review-template-${id}`} className="mb-3">
                <div className="mb-2 flex justify-end">
                  <button
                    type="button"
                    disabled={busy || tpl === null || tpl.trim() === ""}
                    onClick={() => void saveTemplate()}
                    className="rounded-full bg-[var(--primary)] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    保存模板
                  </button>
                </div>
                <p className="mb-1.5 text-[11px] text-[var(--muted-foreground)]">
                  模板指令:{"{{data}}"} 数据自动填 · {"{{ai:提示}}"} AI 预写 ·{" "}
                  {"{{manual:提示}}"} 手写留空。增删小节自由,下次生成按新模板。
                </p>
                <textarea
                  aria-label="复盘模板"
                  disabled={busy}
                  value={tpl ?? ""}
                  onChange={(e) => setTpl(e.target.value)}
                  rows={12}
                  className="w-full resize-y rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3 font-mono text-[12.5px] leading-relaxed outline-none focus:border-[var(--primary)]"
                />
              </div>
            )}
            {generationPreview !== null ? (
              <div className="space-y-2">
                <p role="status" className="text-xs text-[var(--muted-foreground)]">
                  {generationStage}
                </p>
                {canStopGeneration && generationOwner === "manual" && <button type="button" onClick={() => void stopGeneration()} className="rounded-full bg-[var(--muted)] px-3 py-1.5 text-xs font-semibold">停止生成</button>}
                {generationPreview && (
                  <div className="flex max-h-[55vh] flex-col-reverse overflow-y-auto rounded-lg border border-[var(--border)]">
                    <pre aria-label="复盘生成预览" className="whitespace-pre-wrap break-words p-3 font-sans text-sm leading-relaxed">{generationPreview}</pre>
                  </div>
                )}
              </div>
            ) : (embedded ? readOnly : status === "confirmed" && text === null) ? <>
              <ReviewMarkdown content={data.confirmed ?? data.draft ?? "这一期还没有复盘。从一句回顾开始。"} reviewId={id} domain={domain} />
              {(() => {
                const suggestion = data.suggestion;
                if (suggestion === null || suggestion === "") {
                  return data.suggestionPending ? <p role="status" className="mt-4 text-xs text-[var(--muted-foreground)]">AI 建议在后台整理中，复盘已保存…</p>
                    : data.suggestionStatus === "failed" ? <p role="status" className="mt-4 text-xs text-[var(--muted-foreground)]">AI 建议暂未生成成功，已保存的复盘不受影响。</p> : null;
                }
                return (
                  <div className="mt-4 rounded-[12px] bg-[var(--muted)] p-3">
                    <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--primary)]">
                      <Sparkles size={13} /> AI 顺带提议(成就卡 / 下期计划)
                    </p>
                    <ReviewMarkdown content={suggestion} reviewId={id} domain={domain} />
                  </div>
                );
              })()}
            </> : <>
              {kind === "year" && (
                <p className="mb-3 text-xs text-[var(--muted-foreground)]">
                  直接手写，或让 AI 生成初稿后编辑确认。不需要先完成所有月复盘。
                </p>
              )}
              {status === "draft" || text !== null ? (
                <ReviewContentEditor key={id} id={id} content={editing} busy={busy} onChange={setText} run={run} domain={domain} />
              ) : (
                <p className="py-8 text-center text-[13px] text-[var(--muted-foreground)]">
                  {kind === "year"
                    ? "回顾这一年，从想写的地方开始。"
                    : "还没有初稿。到点(周日 21:30 / 每月 1 号)会自动生成,也可以现在手动生成。"}
                </p>
              )}
            </>}
          </section>
        )}
      </div>

       {!embedded && <ReviewArchive
        items={history.data?.items}
        error={!!history.error}
        selectedId={id}
        disabled={busy}
        onSelect={(h) => {
          if (h.id === id || !canLeave()) return;
          setPeriod({ kind: h.kind, id: h.id });
          setText(null);
          setTplOpen(false);
          setTpl(null);
          setError(null);
        }}
       />}
    </div>
  );
}
