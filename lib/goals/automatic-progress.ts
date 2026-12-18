import dayjs from "dayjs";
import type { VaultStore } from "../vault/store";
import { dailyRel } from "../vault/daily";
import { FactConflictError } from "../vault/records";
import { listGoals, goalPeriod } from "./goals";
import { readQuantityDefs } from "../quantities/definitions";
import { effectiveQuantityRecords, quantityHistory } from "../quantities/history";
import { readLibraryProgress } from "../library/progress";
import { listBooks } from "../library/library";
import { assertIntegrationBatchReadable } from "../integrations/checked-batch";
import type { JournalEntry } from "./journal";
import type { Domain } from "../mode";
import type { DailyFrontmatterSnapshot } from "../vault/daily-snapshot";

export interface AutomaticProgress {
  kind: "library" | "bbdc"; recordId: string; factDate: string;
  label: string; value: number; unit: string; href: string;
  month?: string; observedThrough?: string;
}
export async function readAutomaticProgress(store: VaultStore, goalRel: string, range: { from?: string; to?: string }, today = dayjs().format("YYYY-MM-DD"), domain: Domain = "life", daily?: DailyFrontmatterSnapshot): Promise<JournalEntry[]> {
  const { goals, parseErrors } = await listGoals(store, domain);
  if (parseErrors.length) throw new FactConflictError("Automatic progress ownership unavailable");
  const defs = await readQuantityDefs(store), entries: JournalEntry[] = [], seen = new Set<string>();
  function add(goal: string, source: string, date: string, text: string, automatic: AutomaticProgress) {
    if (seen.has(automatic.recordId) || range.from && date < range.from || range.to && date > range.to) return;
    seen.add(automatic.recordId);
    entries.push({ start: 0, end: 0, snapshot: "", excerpt: text, text, blockId: `auto-${automatic.recordId}`, targets: [goal], links: [], measurements: [], simpleList: false, revisions: [], date, source, editable: false, automatic });
  }
  for (const goal of goals.filter(g => g.status !== "archived" && (!goalRel || g.rel === goalRel))) {
    const period = goalPeriod(goal);
    await assertIntegrationBatchReadable(store, [goal.rel, "Personal/quantities.json"]);
    if (goal.libraryProgressBinding) {
      const state = await readLibraryProgress(store), b = state.binding;
      if (!b || b.goalId !== goal.taskbookGoalId || b.goalId !== goal.libraryProgressBinding || b.goalRel !== goal.rel || b.start !== period.start || b.end !== period.end || goal.metric?.source !== "library") throw new FactConflictError("Managed Library ownership unavailable");
      const books = await listBooks(store);
      for (const r of state.records.filter(r => r.effective && r.date >= period.start && r.date <= period.end && r.date <= today)) {
        const matches = books.filter(book => book.workasisBookId === r.bookId);
        if (matches.length > 1) throw new FactConflictError("Duplicate book identity");
        const book = matches[0];
        add(goal.rel, book?.rel ?? r.rel, r.date, `读完《${book?.title ?? r.title}》${book?.author ? ` · ${book.author}` : ""} · +1 本`, { kind: "library", recordId: r.id, factDate: r.date, label: book?.wereadBookId ? "微信读书" : "图书馆", value: 1, unit: "本", href: book ? `/library/${encodeURIComponent(book.title)}` : "/library" });
      }
    }
    const q = defs.find(q => q.goalRel === goal.rel && q.goalId === goal.taskbookGoalId && goal.metric?.source === `quantity:${q.id}` && !q.archived);
    if (!q) continue;
    for (const r of effectiveQuantityRecords(await quantityHistory(store, q.id, daily), period.start, period.end, today).filter(r => r.source === "bbdc")) {
      add(goal.rel, dailyRel(r.date), r.date, `不背单词 · ${r.value} ${q.unit ?? ""}${r.note ? ` · ${r.note}` : ""}`, { kind: "bbdc", recordId: r.id, factDate: r.date, label: "不背单词", value: r.value, unit: q.unit ?? "", href: `/diary?date=${r.date}` });
    }
  }
  return entries.sort((a, b) => b.date.localeCompare(a.date) || a.automatic!.recordId.localeCompare(b.automatic!.recordId));
}
