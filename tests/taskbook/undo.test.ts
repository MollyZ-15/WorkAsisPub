import { expect, it, vi } from "vitest";
import { useTaskbook } from "@/lib/hooks/useTaskbook";

vi.mock("react", () => ({ useRef: (current: unknown) => ({ current }), useLayoutEffect: (effect: () => void) => effect() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("swr", () => ({ default: () => ({ data: { etag: "latest" } }), useSWRConfig: () => ({ mutate: vi.fn() }) }));

it("sends the acknowledged undo etag even when SWR has a newer snapshot", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ error: "stale undo" }, { status: 409 }));
  vi.stubGlobal("fetch", fetcher);
  try {
    const hook = useTaskbook();
    await expect(hook.mutate({ kind: "order", order: { categories: [], goals: {} } }, "acknowledged")).rejects.toThrow("stale undo");
    expect(JSON.parse(fetcher.mock.calls[0][1].body).expectedEtag).toBe("acknowledged");
  } finally { vi.unstubAllGlobals(); }
});
it("returns the acknowledged snapshot rather than the cached snapshot", async () => {
  const acknowledged = { etag: "write-ack", document: { plans: [] } };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(acknowledged)));
  try {
    expect(await useTaskbook().mutate({ kind: "order", order: { categories: [], goals: {} } })).toEqual(acknowledged);
  } finally { vi.unstubAllGlobals(); }
});
