"use client";

import { useRef, useState } from "react";

/** 计划条目添加行:输入框 + 可选目标关联 + 添加按钮。计划页与仪表盘共用。 */
export default function AddItem({
  placeholder,
  goals,
  onAdd,
}: {
  placeholder: string;
  goals: string[];
  onAdd: (content: string, goal?: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [goal, setGoal] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const submit = async () => {
    if (text.trim() === "" || lock.current) return;
    lock.current = true;
    setPending(true);
    try {
      await onAdd(text.trim(), goal || undefined);
      setText("");
    } catch {
      // The parent displays the save error; retain the draft for retry.
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  return (
    <div className="mt-2 flex min-w-0 items-center gap-2 rounded-[10px] bg-[var(--muted)] p-1.5 focus-within:ring-1 focus-within:ring-[var(--primary)]">
      <input
        disabled={pending}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void submit();
        }}
        placeholder={placeholder}
        className="min-w-0 flex-1 border-0 bg-transparent px-1.5 py-1 text-[13px] outline-none"
      />
      {goals.length > 0 && (
        <select
          disabled={pending}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          className="w-28 flex-none rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2 py-1.5 text-xs outline-none"
        >
          <option value="">不关联目标</option>
          {goals.map((g) => (
            <option key={g} value={g}>
              ← {g}
            </option>
          ))}
        </select>
      )}
      <button
        disabled={pending}
        type="button"
        onClick={() => void submit()}
        className="flex-none rounded-full bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-white"
      >
        添加
      </button>
    </div>
  );
}
