import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe("diary session drafts", () => {
  it("restores per-date drafts after remount and clears only the saved date", async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    });
    let drafts = await import("@/components/diary/drafts");
    drafts.writeDiaryDraft("2026-09-09", "Today\nunfinished");
    drafts.writeDiaryDraft("2026-09-08", "Yesterday");
    vi.resetModules();
    drafts = await import("@/components/diary/drafts");
    expect(drafts.readDiaryDraft("2026-09-09")).toBe("Today\nunfinished");
    expect(drafts.readDiaryDraft("2026-09-08")).toBe("Yesterday");
    drafts.writeDiaryDraft("2026-09-09", "");
    expect(values.has("diary:draft:2026-09-09")).toBe(false);
    vi.resetModules();
    drafts = await import("@/components/diary/drafts");
    expect(drafts.readDiaryDraft("2026-09-09")).toBe("");
    expect(drafts.readDiaryDraft("2026-09-08")).toBe("Yesterday");
  });

  it("preserves drafts in memory when accessing sessionStorage throws", async () => {
    vi.stubGlobal("window", {
      get sessionStorage() {
        throw new Error("Blocked");
      },
    });
    const drafts = await import("@/components/diary/drafts");
    expect(drafts.readDiaryDraft("2026-09-09")).toBe("");
    drafts.writeDiaryDraft("2026-09-09", "Keep this");
    drafts.writeDiaryDraft("2026-09-08", "Other day");
    expect(drafts.readDiaryDraft("2026-09-09")).toBe("Keep this");
    drafts.writeDiaryDraft("2026-09-09", "");
    expect(drafts.readDiaryDraft("2026-09-09")).toBe("");
    expect(drafts.readDiaryDraft("2026-09-08")).toBe("Other day");
  });

  it("does not resurrect a saved draft when storage writes or removal fail", async () => {
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: () => "Old draft",
        setItem: () => {
          throw new Error("Full");
        },
        removeItem: () => {
          throw new Error("Blocked");
        },
      },
    });
    const drafts = await import("@/components/diary/drafts");
    expect(drafts.readDiaryDraft("2026-09-09")).toBe("Old draft");
    drafts.writeDiaryDraft("2026-09-09", "New draft");
    expect(drafts.readDiaryDraft("2026-09-09")).toBe("New draft");
    drafts.writeDiaryDraft("2026-09-09", "");
    expect(drafts.readDiaryDraft("2026-09-09")).toBe("");
  });
});
