import { basename } from "node:path";
import { vaultPath } from "@/lib/env";
import { onlyAutomaticNotes, stripAppMarkup } from "@/lib/diary/notes";
import { isValidDate } from "@/lib/habits/view";
import { DailyNotes, dailyRel } from "@/lib/vault/daily";
import { VaultStore } from "@/lib/vault/store";
import { VaultDocumentCache } from "@/lib/vault/document-cache";
import { ignisUrl } from "@/lib/work/learning/ignis-url";

const excerpts = new VaultDocumentCache<string>();

/** One archive entry per date, regardless of how many notes were appended. */
export async function GET() {
  const store = new VaultStore(vaultPath());
  const daily = new DailyNotes(store);
  const dates = [
    ...new Set(
      (await store.listFiles("Daily"))
        .map((file) => {
          const date = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(basename(file))?.[1];
          return date && isValidDate(date) && file === dailyRel(date)
            ? date
            : undefined;
        })
        .filter(
          (date): date is string => date !== undefined && isValidDate(date),
        ),
    ),
  ]
    .sort()
    .reverse();
  const items = [];
  for (const date of dates) {
    const excerpt = await excerpts.read(store, dailyRel(date), "", async () => {
      const { notes } = await daily.readDay(date);
      return onlyAutomaticNotes(notes) ? "" : stripAppMarkup(notes).replace(/\s+/g, " ").trim().slice(0, 100);
    });
    if (excerpt) items.push({ date, excerpt });
  }
  return Response.json({ items, ignisUrl: ignisUrl() });
}
