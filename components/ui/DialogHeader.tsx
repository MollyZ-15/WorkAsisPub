import type { ReactNode } from "react";

const action = "inline-flex min-h-8 shrink-0 items-center justify-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--primary)] disabled:opacity-50 sm:px-2.5";

export const dialogAction = {
  neutral: `${action} border-[var(--border)] text-[var(--foreground)] enabled:hover:bg-[var(--muted)]`,
  primary: `${action} border-transparent bg-[var(--primary)] text-white enabled:hover:bg-[var(--primary-strong)]`,
  danger: `${action} border-red-200 text-red-600 enabled:hover:bg-red-50`,
};

export default function DialogHeader({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--card)] px-4 py-3 max-[359px]:flex-wrap sm:px-5">
    <h2 id={id} tabIndex={-1} title={title} className="min-w-0 flex-1 truncate text-base font-bold max-[359px]:basis-full">{title}</h2>
    <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">{children}</div>
  </header>;
}
