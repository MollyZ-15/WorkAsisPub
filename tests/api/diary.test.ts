import { beforeEach, describe, expect, it, vi } from "vitest";

const { listFiles, readDay } = vi.hoisted(() => ({
  listFiles: vi.fn(),
  readDay: vi.fn(),
}));

vi.mock("@/lib/vault/store", () => ({
  VaultStore: class {
    rootPath = "/vault";
    listFiles = listFiles;
    fileVersion = async () => null;
  },
}));
vi.mock("@/lib/vault/daily", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vault/daily")>()),
  DailyNotes: class {
    readDay = readDay;
  },
}));
vi.mock("@/lib/env", () => ({ vaultPath: () => "/vault" }));

import { GET } from "@/app/api/diary/route";

/** 目标随记写进「生活小记」的原文形态，含块 ID 与创建时间注释。 */
const AUTOMATIC = "### 自动记录\n\n- [[Personal/Goals/2026/我要运动|我要运动]]\n  体重:: 53.4 kg\n  ^wa-note-a15d1cda-214d-46bb-b3b1-708cd2b3cbba\n  <!-- workasis:created:2026-09-20T03:55:50.406Z -->";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("diary archive", () => {
  it("returns an empty archive for an empty vault", async () => {
    listFiles.mockResolvedValue([]);
    expect(await (await GET()).json()).toEqual({ items: [], ignisUrl: null });
    expect(listFiles).toHaveBeenCalledWith("Daily");
  });

  it("uses basenames, deduplicates dates, ignores invalid files and empty notes, and sorts newest first", async () => {
    listFiles.mockResolvedValue([
      "Daily/2025/12/2025-12-31.md",
      "Daily/2026/09/2026-09-09.md",
      "Daily/2026-09-09.md",
      "Daily/2026/09/2026-09-08.md",
      "Daily/2026-02-30.md",
      "Daily/readme.md",
      "Daily/2026-09-10.png",
    ]);
    readDay.mockImplementation(async (date: string) => ({
      notes:
        date === "2026-09-09"
          ? "First entry\nSecond entry"
          : date === "2025-12-31"
            ? "Last year"
            : "  ",
    }));
    expect(await (await GET()).json()).toEqual({
      items: [
        { date: "2026-09-09", excerpt: "First entry Second entry" },
        { date: "2025-12-31", excerpt: "Last year" },
      ],
      ignisUrl: null,
    });
    expect(readDay).toHaveBeenCalledTimes(3);
  });

  it("bounds excerpts without changing stored notes", async () => {
    listFiles.mockResolvedValue(["Daily/2026/09/2026-09-09.md"]);
    readDay.mockResolvedValue({ notes: "a".repeat(200) });
    expect(await (await GET()).json()).toEqual({
      items: [{ date: "2026-09-09", excerpt: "a".repeat(100) }],
      ignisUrl: null,
    });
  });

  it("omits days whose notes are empty", async () => {
    listFiles.mockResolvedValue([
      "Daily/2024/03/2024-03-05.md",
      "Daily/2026/09/2026-09-09.md",
    ]);
    readDay.mockImplementation(async (date: string) => ({
      notes: date === "2024-03-05" ? " \n " : "Recent note",
    }));
    expect(await (await GET()).json()).toEqual({
      items: [{ date: "2026-09-09", excerpt: "Recent note" }],
      ignisUrl: null,
    });
  });

  it("ignores valid date basenames outside their canonical daily path", async () => {
    listFiles.mockResolvedValue([
      "Daily/2026-09-09.md",
      "Daily/2025/09/2026-09-09.md",
      "Daily/2026/08/2026-09-09.md",
      "Daily/backup/2026/09/2026-09-09.md",
      "Daily/2026/02/2026-02-30.md",
    ]);
    expect(await (await GET()).json()).toEqual({ items: [], ignisUrl: null });
    expect(readDay).not.toHaveBeenCalled();
  });

  it("skips days holding nothing but automatic records", async () => {
    listFiles.mockResolvedValue([
      "Daily/2026/09/2026-09-20.md",
      "Daily/2026/09/2026-09-19.md",
    ]);
    readDay.mockImplementation(async (date: string) => ({
      notes: date === "2026-09-20" ? AUTOMATIC : `今天很好\n\n${AUTOMATIC}`,
    }));
    expect(await (await GET()).json()).toEqual({
      items: [
        {
          date: "2026-09-19",
          excerpt: "今天很好 ### 自动记录 - [[Personal/Goals/2026/我要运动|我要运动]] 体重:: 53.4 kg",
        },
      ],
      ignisUrl: null,
    });
  });

  it("strips app block ids and metadata from an excerpt", async () => {
    listFiles.mockResolvedValue(["Daily/2026/09/2026-09-20.md"]);
    readDay.mockResolvedValue({
      notes:
        "手写的一条\n^wa-note-cccccccc-1111-2222-3333-444444444444\n<!-- workasis:date:2026-09-19 -->",
    });
    expect(await (await GET()).json()).toEqual({
      items: [{ date: "2026-09-20", excerpt: "手写的一条" }],
      ignisUrl: null,
    });
  });
});
