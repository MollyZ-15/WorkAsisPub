import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NativeAgentGateway } from "@/lib/agent/gateway";
import { DshEmptyTurnError, type DshNativeClient } from "@/lib/agent/dsh-native";
import { beginVaultSwitch, finishVaultSwitch } from "@/lib/agent/vault-context";

/**
 * NativeAgentGateway:全局开关第二道检查、应用会话→原生会话映射复用、
 * runTurnStreaming 逐 delta yield。客户端用假实现,不触网络。
 */

let dir: string;
let appDb: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "native-gw-"));
  appDb = path.join(dir, "app.db");
  const owner = beginVaultSwitch(appDb);
  finishVaultSwitch(appDb, dir, { ready: true, error: null }, owner);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function fakeClient(runTurnStreamingImpl?: (sessionId: string, text: string) => AsyncGenerator<string, void>) {
  const createSession = vi.fn(async () => "session-native-1");
  const runTurnStreaming = vi.fn(
    runTurnStreamingImpl ??
      (async function* () {
        yield "真实";
        yield "回复";
      }),
  );
  return { client: { createSession, runTurnStreaming } as unknown as DshNativeClient, createSession, runTurnStreaming };
}

async function collect(stream: AsyncIterable<string>): Promise<string> {
  let out = "";
  for await (const chunk of stream) out += chunk;
  return out;
}

describe("NativeAgentGateway", () => {
  it("全局开关关闭时抛错,不触达原生客户端", async () => {
    const { client, createSession } = fakeClient();
    const gw = new NativeAgentGateway({ client, appDb, enabled: () => false });
    await expect(collect(gw.chat("default", "你好"))).rejects.toThrow("全局关闭");
    expect(createSession).not.toHaveBeenCalled();
  });

  it("应用 sessionId 映射原生会话并复用;回复逐 delta yield", async () => {
    const { client, createSession, runTurnStreaming } = fakeClient();
    const gw = new NativeAgentGateway({ client, appDb, enabled: () => true });

    expect(await collect(gw.chat("default", "第一条"))).toBe("真实回复");
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(runTurnStreaming).toHaveBeenCalledWith("session-native-1", "第一条");

    expect(await collect(gw.chat("default", "第二条"))).toBe("真实回复");
    expect(createSession).toHaveBeenCalledTimes(1); // 映射复用,不重建

    // 另一个应用会话 → 另一个原生会话
    expect(await collect(gw.chat("opener:2026-09-11", "开场白"))).toBe("真实回复");
    expect(createSession).toHaveBeenCalledTimes(2);
  });

  it("静默空转(provider 未配置)按失败传播,由消费者确定性降级", async () => {
    const { client } = fakeClient(async function* () {
      throw new DshEmptyTurnError("turn 完成但无输出");
    });
    const gw = new NativeAgentGateway({ client, appDb, enabled: () => true });
    await expect(collect(gw.chat("default", "x"))).rejects.toThrow(DshEmptyTurnError);
  });

  it("switching data locations creates a fresh native session for the same app conversation", async () => {
    const { client, createSession } = fakeClient();
    const gw = new NativeAgentGateway({ client, appDb, enabled: () => true });
    await collect(gw.chat("default", "old"));
    const owner = beginVaultSwitch(appDb);
    finishVaultSwitch(appDb, `${dir}/new`, { ready: true, error: null }, owner);
    await collect(gw.chat("default", "new"));
    expect(createSession).toHaveBeenCalledTimes(2);
  });
});
