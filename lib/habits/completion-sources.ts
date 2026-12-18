import { readDailyFacts, readDailySources } from "../vault/daily-schema";

/** Only explicit, active non-manual sources lock normal cancellation. */
export function completionSources(data: Record<string, unknown>, name: string): string[] {
  return Object.entries(readDailySources(data, name)).filter(([source, done]) => source !== "manual" && done).map(([source]) => source);
}

export function completionSourceLabel(sources: string[] = []): string {
  return sources.map(source => source === "xunji" ? "训记" : source === "health" ? "Apple 健康" : source === "bbdc" ? "不背单词" : source.startsWith("quantity:") ? `数量：${source.slice(9)}` : source).join("、");
}

export function completionLockReason(sources: string[] = []): string {
  return sources.length ? `来源：${completionSourceLabel(sources)}；该日已由来源完成，不可手动取消，请到对应来源调整。备注仍可编辑。` : "";
}

function asMap(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** 每个来源一行详细备注：不背单词给出新学/复习词数，数量来源给出当日累计。 */
export function completionNotes(data: Record<string, unknown>, name: string): string[] {
  const notes: string[] = [];
  for (const source of completionSources(data, name)) {
    if (source === "bbdc") {
      let learned = 0, reviewed = 0, found = false;
      for (const row of Object.values(asMap(data.bbdc) ?? {})) {
        const record = asMap(row);
        if (!record || record.habit !== name) continue;
        found = true;
        if (typeof record.learned === "number") learned += record.learned;
        if (typeof record.reviewed === "number") reviewed += record.reviewed;
      }
      notes.push(found ? `不背单词：新学 ${learned} 词，复习 ${reviewed} 词` : "不背单词");
    } else if (source.startsWith("quantity:")) {
      const key = source.slice(9);
      const total = readDailyFacts(data).quantities[key];
      notes.push(typeof total === "number" ? `「${key}」当日累计 ${total}` : `数量：${key}`);
    } else {
      notes.push(source === "xunji" ? "训记" : source === "health" ? "Apple 健康" : source);
    }
  }
  return notes;
}
