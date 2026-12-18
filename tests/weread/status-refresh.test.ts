import { beforeEach, expect, it, vi } from "vitest";
import { useIntegrations } from "@/lib/hooks/useIntegrations";
import { useWereadStatus } from "@/lib/hooks/useWeread";

const swr = vi.hoisted(() => ({ use: vi.fn(), invalidate: vi.fn(), mutate: vi.fn() }));
vi.mock("swr", () => ({ default: swr.use, useSWRConfig: () => ({ mutate: swr.invalidate }) }));

beforeEach(() => {
  vi.clearAllMocks();
  swr.use.mockReturnValue({ mutate: swr.mutate });
});

it.each([
  ["settings", useIntegrations],
  ["library", useWereadStatus],
] as const)("refreshes local status while the %s page stays open", (_name, hook) => {
  hook();
  const [url, , options] = swr.use.mock.calls[0];
  expect(url).toMatch(/^\/api\/(settings\/integrations|weread)$/);
  expect(options?.refreshInterval).toBeGreaterThan(0);
  expect(options?.refreshInterval).toBeLessThanOrEqual(60_000);
});

it("invalidates the settings indicator after manual sync", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ state: "ok" }));
  try {
    await useWereadStatus().syncNow();
    const matches = swr.invalidate.mock.calls.some(([filter]) =>
      typeof filter === "function" && filter("/api/settings/integrations"));
    expect(matches).toBe(true);
  } finally {
    fetcher.mockRestore();
  }
});
