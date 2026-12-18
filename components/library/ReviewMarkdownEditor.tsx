"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { Maximize2, Minimize2 } from "lucide-react";

type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

const SAVE_LABEL: Record<SaveState, string> = {
  idle: "",
  dirty: "待保存…",
  saving: "保存中…",
  saved: "已保存",
  error: "保存失败,会重试",
};

/**
 * 观后感长文编辑器(spec §4.5):markdown 自动保存(停顿 1s 落盘,
 * 与 Obsidian 共享同一文件),可展开全屏,长度不限。
 */
export default function ReviewMarkdownEditor({
  initial,
  onSave,
}: {
  initial: string;
  onSave: (review: string) => Promise<void>;
}) {
  const [text, setText] = useState(initial);
  const [state, setState] = useState<SaveState>("idle");
  const [full, setFull] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  const saving = useRef(false);
  // flush 异步执行时读最新文本(text 闭包会过期)
  const textRef = useRef(text);

  const flush = async () => {
    if (!dirty.current || saving.current) return;
    saving.current = true;
    dirty.current = false;
    setState("saving");
    try {
      await onSave(textRef.current);
      setState(dirty.current ? "dirty" : "saved");
    } catch {
      dirty.current = true;
      setState("error");
      schedule(3000); // 失败后重试
    } finally {
      saving.current = false;
      if (dirty.current) schedule(800);
    }
  };

  const schedule = (ms: number) => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), ms);
  };

  const onChange = (v: string) => {
    textRef.current = v;
    setText(v);
    dirty.current = true;
    setState("dirty");
    schedule(1000);
  };

  // 卸载/关闭页面前尽力保存
  useEffect(() => {
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      if (dirty.current && !saving.current) {
        void onSave(textRef.current).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);

  return (
    <div
      className={clsx(
        "flex flex-col rounded-[18px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[0_4px_20px_rgba(140,124,240,0.06)]",
        full && "fixed inset-0 z-50 rounded-none"
      )}
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[13px] font-bold">观后感</h2>
        <div className="flex items-center gap-3">
          <span
            className={clsx(
              "text-[11px]",
              state === "error"
                ? "text-[#E05B8A]"
                : "text-[var(--muted-foreground)]"
            )}
          >
            {SAVE_LABEL[state]}
          </span>
          <button
            type="button"
            onClick={() => setFull((f) => !f)}
            aria-label={full ? "退出全屏" : "全屏编辑"}
            className="text-[var(--muted-foreground)] hover:text-[var(--primary)]"
          >
            {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </div>
      <textarea
        value={text}
        onChange={(e) => onChange(e.target.value)}
        placeholder="写点什么…markdown 自动保存,Obsidian 里打开同一份文件也能看到"
        className={clsx(
          "w-full flex-1 resize-none rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 font-mono text-[13px] leading-relaxed outline-none focus:border-[var(--primary)]",
          full ? "" : "min-h-[220px]"
        )}
      />
    </div>
  );
}
