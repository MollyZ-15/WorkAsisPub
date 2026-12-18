import type { VaultStore } from "./store";
import { dailyRel } from "./daily";
import { parseFrontmatter } from "./frontmatter";

export type DailyFrontmatterSnapshot = ReadonlyArray<
  { date: string; data: Record<string, unknown> } | { date: string; error: unknown }
>;

/** Read each canonical daily note once. Consumers retain their own parse-error policy. */
export async function readDailyFrontmatter(store: VaultStore): Promise<DailyFrontmatterSnapshot> {
  const days: Array<DailyFrontmatterSnapshot[number]> = [];
  for (const file of await store.listFiles("Daily")) {
    const date = /(?:^|\/)(\d{4}-\d{2}-\d{2})\.md$/.exec(file)?.[1];
    if (!date) continue;
    try {
      if (dailyRel(date) !== file) continue;
    } catch (error) {
      days.push({ date, error });
      continue;
    }
    const raw = await store.readFile(file);
    try { days.push({ date, data: parseFrontmatter(raw).data }); }
    catch (error) { days.push({ date, error }); }
  }
  return days;
}
