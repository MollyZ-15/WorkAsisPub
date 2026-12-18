"use client";

import { useEffect, useRef, type ReactNode } from "react";
import clsx from "clsx";

export default function Modal({ labelledBy, onCancel, children, wide = false, mobileSheet = false, closeOnBackdrop = true, returnFocusTo }: {
  labelledBy: string;
  onCancel: () => void;
  children: ReactNode;
  wide?: boolean;
  mobileSheet?: boolean;
  closeOnBackdrop?: boolean;
  returnFocusTo?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    const initial = element?.querySelector<HTMLElement>("[data-dialog-focus]:not(:disabled)") ??
      document.getElementById(labelledBy);
    initial?.focus({ preventScroll: true });
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      } else if (returnFocusTo) {
        document.querySelector<HTMLElement>(returnFocusTo)?.focus({ preventScroll: true });
      }
    };
  }, [labelledBy, returnFocusTo]);

  return <dialog
    ref={dialog}
    aria-labelledby={labelledBy}
    onCancel={event => { event.preventDefault(); onCancel(); }}
    onClick={event => { if (closeOnBackdrop && event.target === event.currentTarget) onCancel(); }}
    className={clsx(
      "fixed inset-0 m-auto max-h-[85dvh] overflow-y-auto rounded-[20px] border-0 bg-[var(--card)] p-0 text-[var(--foreground)] backdrop:bg-black/30",
      wide ? "w-[calc(100%_-_24px)] max-w-[620px]" : "w-[calc(100%_-_2rem)] max-w-[480px]",
      mobileSheet && "max-sm:top-auto max-sm:bottom-0 max-sm:my-0 max-sm:w-full max-sm:rounded-b-none",
    )}
  >{children}</dialog>;
}
