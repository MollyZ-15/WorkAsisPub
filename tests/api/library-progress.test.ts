import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/lib/env", () => ({ vaultPath: () => "/tmp/library-api-test", tryAppDbPath: () => null }));
vi.mock("@/lib/library/progress", () => ({
  libraryProgressSettings: vi.fn(async () => ({ state: { version: 1, binding: null, records: [] }, goals: [] })),
  previewLibraryProgress: vi.fn(async () => ({ token: "preview-token", before: 0, after: 1 })),
  confirmLibraryProgress: vi.fn(), reconcileLibraryProgress: vi.fn(), pauseLibraryProgress: vi.fn(),
}));
import { POST } from "@/app/api/library/progress/route";
import { previewLibraryProgress, confirmLibraryProgress } from "@/lib/library/progress";
import { FactConflictError } from "@/lib/vault/records";
const request = (body: unknown) => new Request("http://test/api/library/progress", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
beforeEach(() => vi.clearAllMocks());
it("previews without confirmation and rejects direct resume and malformed inputs", async () => {
  expect((await POST(request({ action: "preview", goalRel: "Personal/Goals/2026/Read.md" }))).status).toBe(200);
  expect(previewLibraryProgress).toHaveBeenCalledOnce(); expect(confirmLibraryProgress).not.toHaveBeenCalled();
  for (const body of [null, [], { action: "resume" }, { action: "confirm" }]) expect((await POST(request(body))).status).toBe(400);
  expect((await POST(new Request("http://test/api/library/progress", { method: "POST", body: "{" }))).status).toBe(400);
});
it("maps stale confirmations to conflict", async () => {
  vi.mocked(confirmLibraryProgress).mockRejectedValueOnce(new FactConflictError("Source changed"));
  expect((await POST(request({ action: "confirm", token: "stale" }))).status).toBe(409);
});
