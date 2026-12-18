"use client";

import { useEffect, useRef, useState } from "react";

/**
 * 目录树里的就地命名输入(Obsidian 风格):输入名字,回车提交,Esc 取消。
 * target 是相对 Notes 的目标路径(文件含 .md,目录不含),非法或为空时提示。
 */
export default function InlineNameInput({
  target,
  busy,
  onSubmit,
  onCancel,
}: {
  target: string;
  busy: boolean;
  onSubmit: (target: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = async () => {
    const clean = name.trim();
    if (submitting || busy) return;
    if (clean === "") {
      setError("名字不能为空");
      return;
    }
    // eslint-disable-next-line no-control-regex
    if (/[\\/\u0000-\u001f]/u.test(clean) || clean.startsWith(".") || clean === "..") {
      setError("名字不能包含 / 或以点开头");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(target ? `${target}/${clean}` : clean);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-lg border border-[var(--primary)] bg-[var(--card)] p-1">
      <input
        ref={inputRef}
        aria-label="名称"
        className="w-full rounded-md bg-transparent px-2 py-1 text-xs outline-none"
        value={name}
        maxLength={80}
        disabled={submitting || busy}
        onChange={(event) => {
          setName(event.target.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void submit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        onBlur={() => {
          if (!submitting) onCancel();
        }}
      />
      {error && (
        <p role="alert" className="px-2 pb-1 text-[11px] text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
