import { afterEach, expect, it, vi } from "vitest";
import { apply } from "../../server/dsh-plugin/index.js";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it("activates the real plugin tool fence and rejects jobs outside an admitted tool", async () => {
  vi.stubEnv("DSH_DRAIN_PORT", "0");
  const effects: Array<() => void> = [];
  const listeners = new Map<string, (...args: any[]) => any>();
  const operations: string[] = [];
  vi.stubGlobal("fetch", async (_url: unknown, options?: RequestInit) => {
    if (options?.method === "POST") {
      operations.push(JSON.parse(String(options.body)).action);
      return Response.json({ lease: "tool-lease", ok: true });
    }
    return Response.json({ tools: [] });
  });
  const jobs = { start: () => "job-1", list: () => [] };
  const ctx = {
    jobs, agents: { list: () => [] },
    tools: { register() {} }, llm: { stream() {} },
    workspaceRegistry: { async list() { return []; }, async create() {} },
    on(name: string, listener: (...args: any[]) => any) { listeners.set(name, listener); },
    effect(effect: () => () => void) { effects.push(effect()); },
  };
  try {
    await apply(ctx, { callbackUrl: "http://test/agent-tools", secret: "test" });
    const spec = { owner: { session: { id: "a" } } };
    expect(() => (jobs.start as (...args: any[]) => unknown)(spec)).toThrow("lease");
    const result = await listeners.get("tools/execute")!({ agent: spec.owner }, async () => (jobs.start as (...args: any[]) => unknown)(spec));
    expect(result).toBe("job-1");
    expect(operations).toEqual(["acquire", "release"]);
  } finally { effects.reverse().forEach(dispose => dispose()); }
});
