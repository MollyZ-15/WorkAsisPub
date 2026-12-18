import { afterEach, expect, it, vi } from "vitest";
import { loadQuantitySource } from "@/lib/quantities/sync-runtime";
import { bbdcService } from "@/lib/bbdc/runtime";
vi.mock("@/lib/bbdc/runtime", () => ({ bbdcService: vi.fn() }));
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });
it("keeps BBDC learned and reviewed separate", async () => {
  vi.mocked(bbdcService).mockReturnValue({ quantitySnapshot: async () => [{ date: "2026-09-01", learned: 4, reviewed: 20 }] } as ReturnType<typeof bbdcService>);
  expect(await loadQuantitySource({ source: "bbdc", start: "2026-01-01", end: "2026-12-31" })).toEqual([{ date: "2026-09-01", value: 4, reviewed: 20 }]);
});
