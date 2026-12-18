import type { ReactNode } from "react";
import { Search } from "lucide-react";

export const collectionAction = "inline-flex min-h-9 shrink-0 items-center justify-center gap-1 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-white focus-visible:outline-2 focus-visible:outline-[var(--primary)] disabled:opacity-50";

export default function CollectionHeader({ title, children }: { title: string; children?: ReactNode }) {
  return <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
    <h1 className="text-[22px] font-extrabold">{title}</h1>
    {children && <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{children}</div>}
  </header>;
}

export function CollectionSearch({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="flex min-h-9 min-w-0 max-w-full items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 text-xs focus-within:border-[var(--primary)]">
    <Search size={15} className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
    <input type="search" aria-label={label} placeholder={label} value={value} onChange={event => onChange(event.target.value)}
      className="min-w-0 w-40 bg-transparent py-1 focus:outline-none" />
  </label>;
}
