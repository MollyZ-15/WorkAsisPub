import type { JournalEntry } from "@/lib/goals/journal";

export default function SourceRecords({ records, goalNames = {} }: { records: JournalEntry[]; goalNames?: Record<string, string> }) {
  return <div className="min-w-0 divide-y divide-[var(--border)]">
    {records.map(record => {
      const source = record.automatic;
      if (!source) return null;
      return <article key={source.recordId} data-source-record-id={source.recordId} className="min-w-0 px-2 py-2">
        <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="rounded bg-[var(--muted)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">{source.label} · 只读</span>
          <a href={source.href} className="min-w-0 flex-1 break-words text-xs hover:text-[var(--primary)] hover:underline">{record.text}</a>
          <span className="whitespace-nowrap text-[11px] text-emerald-700">{source.value} {source.unit}</span>
        </div>
        <p className="flex flex-wrap gap-x-2 text-[11px] text-[var(--muted-foreground)]"><time dateTime={record.date}>{record.date}</time>{record.targets.map(target => goalNames[target] && <span key={target}>{goalNames[target]}</span>)}</p>
      </article>;
    })}
  </div>;
}
