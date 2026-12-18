"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

export type GoalMenuAction = "edit" | "archive" | "delete";

export default function GoalContextMenu({ x, y, trigger, onClose, onAction }: {
  x: number;
  y: number;
  trigger: HTMLElement;
  onClose: () => void;
  onAction: (action: GoalMenuAction) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = menu.current!;
    element.style.left = `${Math.max(4, Math.min(x, window.innerWidth - element.offsetWidth - 4))}px`;
    element.style.top = `${Math.max(4, Math.min(y, window.innerHeight - element.offsetHeight - 4))}px`;
    element.querySelector("button")?.focus({ preventScroll: true });
  }, [x, y, trigger]);

  useEffect(() => {
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) onClose();
    };
    window.addEventListener("pointerdown", dismissOutside);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    window.addEventListener("scroll", onClose, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", dismissOutside);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  return createPortal(
    <div ref={menu} role="menu" aria-label="目标操作" className="fixed z-50 w-36 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 shadow-lg"
      onContextMenu={event => event.preventDefault()}
      onKeyDown={event => {
        if (event.key === "Escape" || event.key === "Tab") {
          onClose();
          trigger.focus({ preventScroll: true });
          if (event.key === "Escape") event.preventDefault();
          return;
        }
        const items = Array.from(event.currentTarget.querySelectorAll("button"));
        const current = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = { ArrowDown: (current + 1) % items.length, ArrowUp: (current + items.length - 1) % items.length, Home: 0, End: items.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        items[next]?.focus({ preventScroll: true });
      }}>
      {([["edit", "编辑目标"], ["archive", "归档目标"], ["delete", "删除目标"]] as const).map(([action, label]) => (
        <button key={action} type="button" role="menuitem" tabIndex={-1}
          className={`block w-full rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--muted)] focus-visible:bg-[var(--muted)] ${action === "delete" ? "text-red-600" : ""}`}
          onClick={() => { onClose(); onAction(action); }}>
          {label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
