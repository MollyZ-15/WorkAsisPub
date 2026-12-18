const drafts = new Map<string, string>();

/** Memory also preserves drafts during client navigation if storage is blocked. */
export function readDiaryDraft(date: string): string {
  if (drafts.has(date)) return drafts.get(date)!;
  try {
    const text = window.sessionStorage.getItem(`diary:draft:${date}`) ?? "";
    drafts.set(date, text);
    return text;
  } catch {
    return "";
  }
}

export function writeDiaryDraft(date: string, text: string): void {
  drafts.set(date, text);
  try {
    if (text) window.sessionStorage.setItem(`diary:draft:${date}`, text);
    else window.sessionStorage.removeItem(`diary:draft:${date}`);
  } catch {
    // Keep the in-memory draft when storage is unavailable or full.
  }
}
