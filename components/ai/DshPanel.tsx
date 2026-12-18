"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { loadDshEmbedUrl } from "@/lib/agent/dsh-embed";
import type { AIRuntimeState } from "@/lib/agent/ai-runtime";
import type { Mode } from "@/lib/mode";

/**
 * dsh 官方 UI 浮窗:iframe 指向 dsh 认证代理(会话 cookie 由代理校验,
 * dsh 启动 token 由代理在根路径自动注入,不落客户端)。
 * 桌面:右侧停靠面板,与视口等高,可切换全屏;移动端:全屏接管。
 * 运行时未就绪时按状态机呈现:启动中 / 启动失败(含原因与日志尾部,可重试),
 * 不再是无限白屏。
 */
export default function DshPanel({
  open = true,
  ready,
  mode = "life",
  runtime,
  onClose,
  onRetry,
}: {
  open?: boolean;
  ready: boolean;
  /** 当前模式；决定这个浮窗里新开的会话属于哪个域。 */
  mode?: Mode;
  runtime?: AIRuntimeState;
  onClose: () => void;
  onRetry?: () => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [width, setWidth] = useState(440);
  const [resizing, setResizing] = useState(false);
  const dragRef = useRef<{ x: number; width: number } | null>(null);
  const [src, setSrc] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!ready) return;
    let disposed = false;
    void loadDshEmbedUrl(fetch, mode).then(
      url => { if (!disposed) { setError(undefined); setSrc(url); } },
      reason => { if (!disposed) setError(String(reason)); },
    );
    return () => { disposed = true; };
  }, [ready]);

  useEffect(() => {
    if (open && ready) iframeRef.current?.focus();
  }, [open, ready, src]);

  /**
   * 模式是活的:iframe 不随模式重挂(重挂会丢掉当前会话),所以切换模式后
   * 用 postMessage 告知原生侧。注入脚本据此更新后续请求带的归属,新会话
   * 就落在新模式里;已建立的会话归属不变(归属由发起入口决定)。
   */
  useEffect(() => {
    if (!ready || src === undefined) return;
    iframeRef.current?.contentWindow?.postMessage({ type: "workasis-mode", mode }, window.location.origin);
  }, [mode, ready, src]);

  const resizeWidth = (next: number) => setWidth(Math.min(window.innerWidth, Math.max(320, next)));

  return (
    <div
      role="dialog"
      aria-label="WorkAsis AI(dsh)"
      inert={!open}
      style={{ display: open ? undefined : "none", "--ai-panel-width": `${width}px` } as CSSProperties}
      className={
        fullscreen
          ? "fixed inset-0 z-50 flex flex-col overflow-hidden bg-[var(--card)] shadow-2xl"
          : "fixed inset-0 z-50 flex flex-col overflow-hidden bg-[var(--card)] shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:w-[var(--ai-panel-width)] md:max-w-full md:border-l md:border-[var(--border)]"
      }
    >
      {!fullscreen && (
        <div
          role="separator"
          aria-label="调整 AI 窗口宽度"
          aria-orientation="vertical"
          aria-valuemin={320}
          aria-valuenow={width}
          tabIndex={0}
          className="absolute inset-y-0 left-0 z-10 hidden w-2 touch-none cursor-col-resize hover:bg-[var(--border)] focus-visible:bg-[var(--border)] md:block"
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.focus();
            dragRef.current = { x: event.clientX, width: event.currentTarget.parentElement!.getBoundingClientRect().width };
            event.currentTarget.setPointerCapture(event.pointerId);
            setResizing(true);
          }}
          onPointerMove={event => {
            if (dragRef.current) resizeWidth(dragRef.current.width + dragRef.current.x - event.clientX);
          }}
          onPointerUp={event => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            dragRef.current = null;
            setResizing(false);
          }}
          onLostPointerCapture={() => { dragRef.current = null; setResizing(false); }}
          onPointerCancel={() => { dragRef.current = null; setResizing(false); }}
          onKeyDown={event => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            resizeWidth(event.currentTarget.parentElement!.getBoundingClientRect().width + (event.key === "ArrowLeft" ? 20 : -20));
          }}
        />
      )}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border)] px-3">
        <span className="text-[13px] font-medium text-[var(--muted-foreground)]">WorkAsis AI</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={fullscreen ? "退出全屏" : "全屏"}
            onClick={() => setFullscreen((v) => !v)}
            className="hidden rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] md:block"
          >
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)]"
          >
            <X size={15} />
          </button>
        </div>
      </div>
      {runtime !== undefined && (runtime.status === "dead" || runtime.status === "blocked") ? (
        <div role="alert" className="flex flex-1 flex-col gap-2 overflow-auto p-4 text-sm">
          <p className="font-medium text-[#E5484D]">AI 启动失败:{runtime.error.message}</p>
          {runtime.error.detail !== undefined && (
            <p className="text-[var(--muted-foreground)]">{runtime.error.detail}</p>
          )}
          {runtime.error.logTail.length > 0 && (
            <pre className="max-h-48 overflow-auto rounded-lg bg-[var(--muted)] p-2 text-[11px] leading-relaxed whitespace-pre-wrap">
              {runtime.error.logTail.join("\n")}
            </pre>
          )}
          {onRetry !== undefined && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-1 self-start rounded-lg bg-[var(--primary)] px-3 py-1.5 text-[13px] font-semibold text-white"
            >
              重试
            </button>
          )}
        </div>
      ) : runtime?.status === "external" && !runtime.healthy ? (
        <div role="alert" className="p-4 text-sm">dsh 代理不可达(外部模式),请确认 dsh 容器已启动。</div>
      ) : error ? (
        <div role="alert" className="p-4 text-sm">无法打开当前数据位置的 AI：{error}</div>
      ) : ready && src ? (
        <iframe
          ref={iframeRef}
          src={src}
          title="WorkAsis AI(dsh 官方界面)"
          allow="fullscreen; clipboard-read; clipboard-write"
          className="h-full w-full flex-1 border-0"
          style={{ pointerEvents: resizing ? "none" : undefined }}
        />
      ) : (
        <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--muted-foreground)]">
          {runtime?.status === "starting" ? `AI 启动中:${runtime.stage}…` : "dsh 正在启动,首次约需几秒钟…"}
        </div>
      )}
    </div>
  );
}
