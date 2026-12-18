import { describe, expect, it, vi } from "vitest";
import { createPolicyWatcher, isExecutionRequest } from "../../server/dsh-policy.mjs";

function watcherWith(policy: { enabled: boolean; epoch: number }, extra: Record<string, unknown> = {}) {
  const fetchImpl = vi.fn(async () => ({
    ok: true,
    json: async () => policy,
  }));
  const watcher = createPolicyWatcher({
    policyUrl: "http://workasis:3000/api/internal/ai-policy",
    internalSecret: "s",
    fetchImpl: fetchImpl as unknown as typeof fetch,
    intervalMs: 60_000,
    ...extra,
  });
  return { watcher, fetchImpl };
}

describe("isExecutionRequest", () => {
  it("执行类 RPC 命中黑名单", () => {
    expect(isExecutionRequest({ method: "POST", url: "/api/session/prompt" })).toBe(true);
    expect(isExecutionRequest({ method: "POST", url: "/api/session/updateQueue" })).toBe(true);
    expect(isExecutionRequest({ method: "POST", url: "/api/session/fork" })).toBe(true);
    expect(isExecutionRequest({ method: "POST", url: "/api/session/create" })).toBe(true);
  });
  it("设置/读取/连接测试不命中", () => {
    expect(isExecutionRequest({ method: "POST", url: "/api/settings/namespace.read" })).toBe(false);
    expect(isExecutionRequest({ method: "POST", url: "/api/session/modelCatalog" })).toBe(false);
    expect(isExecutionRequest({ method: "POST", url: "/api/session/list" })).toBe(false);
    expect(isExecutionRequest({ method: "POST", url: "/api/session/page" })).toBe(false);
    expect(isExecutionRequest({ method: "POST", url: "/api/session/cancel" })).toBe(false);
  });
  it("GET 一律不命中(页面/资产放行)", () => {
    expect(isExecutionRequest({ method: "GET", url: "/api/session/prompt" })).toBe(false);
    expect(isExecutionRequest({ method: "GET", url: "/" })).toBe(false);
  });
});

describe("policy watcher", () => {
  it("closes active connections when revocation state becomes unavailable or malformed", async () => {
    const onDisabled = vi.fn();
    const { watcher, fetchImpl } = watcherWith({ enabled: true, epoch: 3 }, { onDisabled });
    await watcher.poll();
    fetchImpl.mockRejectedValueOnce(new Error("offline"));
    await watcher.poll();
    expect(onDisabled).toHaveBeenCalledTimes(1);
    await watcher.poll();
    fetchImpl.mockImplementation(async () => ({ ok: true, json: async () => ({ enabled: true, epoch: -1 }) }));
    await watcher.poll();
    expect(onDisabled).toHaveBeenCalledTimes(2);
    expect(watcher.state()).toEqual({ enabled: false, epoch: 3 });
  });
  it("启动即 fail-closed:首轮轮询前拒绝执行类、放行设置", async () => {
    const { watcher } = watcherWith({ enabled: true, epoch: 1 });
    expect(await watcher.allowWhileDisabled({ method: "POST", url: "/api/session/prompt" })).toBe(false);
    expect(await watcher.allowWhileDisabled({ method: "POST", url: "/api/settings/x" })).toBe(true);
  });

  it("enabled=true 时全部放行", async () => {
    const { watcher } = watcherWith({ enabled: true, epoch: 1 });
    await watcher.poll();
    expect(await watcher.allowWhileDisabled({ method: "POST", url: "/api/session/prompt" })).toBe(true);
  });

  it("enabled=false 时执行类拒绝、设置/连接测试放行", async () => {
    const { watcher } = watcherWith({ enabled: false, epoch: 1 });
    await watcher.poll();
    expect(await watcher.allowWhileDisabled({ method: "POST", url: "/api/session/prompt" })).toBe(false);
    expect(await watcher.allowWhileDisabled({ method: "POST", url: "/api/session/create" })).toBe(false);
    expect(await watcher.allowWhileDisabled({ method: "POST", url: "/api/session/modelCatalog" })).toBe(true);
    expect(await watcher.allowWhileDisabled({ method: "GET", url: "/" })).toBe(true);
  });

  it("轮询失败 fail-closed 且不清空已知纪元", async () => {
    const onRevoked = vi.fn();
    const { watcher, fetchImpl } = watcherWith({ enabled: true, epoch: 3 }, { onRevoked });
    await watcher.poll();
    expect(watcher.state()).toEqual({ enabled: true, epoch: 3 });
    fetchImpl.mockRejectedValueOnce(new Error("network down"));
    await watcher.poll();
    // 网络失败 → 视为 disabled(拒绝执行),纪元保留
    expect(await watcher.allowWhileDisabled({ method: "POST", url: "/api/session/prompt" })).toBe(false);
    expect(watcher.state().epoch).toBe(3);
    expect(onRevoked).not.toHaveBeenCalled();
  });

  it("纪元变化触发撤销回调", async () => {
    const onRevoked = vi.fn();
    const { watcher, fetchImpl } = watcherWith({ enabled: true, epoch: 3 }, { onRevoked });
    await watcher.poll();
    fetchImpl.mockImplementation(async () => ({ ok: true, json: async () => ({ enabled: true, epoch: 4 }) }));
    await watcher.poll();
    expect(onRevoked).toHaveBeenCalledTimes(1);
  });

  it("开→关过渡:触发 onDisabled 并取消运行中会话", async () => {
    const onDisabled = vi.fn();
    const cancelled: string[] = [];
    const rpcCall = vi.fn(async (method: string, payload: { sessionId: string }) => {
      if (method === "session/list") {
        return { items: [
          { sessionId: "a", running: true },
          { sessionId: "b", running: false },
          { sessionId: "c", running: true },
        ] };
      }
      if (method === "session/cancel") cancelled.push(payload.sessionId);
      return {};
    });
    const { watcher, fetchImpl } = watcherWith({ enabled: true, epoch: 1 }, { onDisabled, rpcCall });
    await watcher.poll();
    fetchImpl.mockImplementation(async () => ({ ok: true, json: async () => ({ enabled: false, epoch: 1 }) }));
    await watcher.poll();
    expect(onDisabled).toHaveBeenCalledTimes(1);
    expect(cancelled).toEqual(["a", "c"]);
    expect(await watcher.allowWhileDisabled({ method: "POST", url: "/api/session/prompt" })).toBe(false);
  });

  it("关→关不重复触发 onDisabled", async () => {
    const onDisabled = vi.fn();
    const { watcher } = watcherWith({ enabled: false, epoch: 1 }, { onDisabled });
    await watcher.poll();
    await watcher.poll();
    expect(onDisabled).not.toHaveBeenCalled();
  });
});
