import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { collectDeleteSet, createControlServer, removeSessionDirs } from "../../server/dsh-control.mjs";

const SECRET = "internal-secret";
const authed = { "content-type": "application/json", "x-dsh-internal": SECRET };

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("not listening");
      resolve(address.port);
    });
  });
}

async function post(port: number, urlPath: string, body: unknown, headers: Record<string, string> = authed) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** 假 RPC:session/list 由磁盘目录驱动,模拟派生索引随持久化对账。 */
function fakeRpc(home: string, parents: Record<string, string | undefined>, runningIds: Set<string>) {
  const cancelled: string[] = [];
  const rpcCall = async (method: string, payload: { sessionId?: string }) => {
    if (method === "session/list") {
      const items = Object.keys(parents)
        .filter((id) => existsSync(path.join(home, "sessions", "proj", id)))
        .map((id) => ({
          sessionId: id,
          parentSessionId: parents[id],
          running: runningIds.has(id),
        }));
      return { items };
    }
    if (method === "session/cancel") {
      cancelled.push(payload.sessionId ?? "");
      runningIds.delete(payload.sessionId ?? "");
      return {};
    }
    throw new Error(`unexpected method ${method}`);
  };
  return { rpcCall, cancelled };
}

describe("dsh-control 永久删除", () => {
  let home: string;
  let server: http.Server;
  let port: number;

  beforeEach(async () => {
    home = await mkdtemp(path.join(tmpdir(), "dsh-control-"));
    for (const id of ["session-a", "session-b", "session-c"]) {
      const dir = path.join(home, "sessions", "proj", id);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "session.jsonl"), "{}\n");
    }
  });

  afterEach(async () => {
    server?.close();
    await rm(home, { recursive: true, force: true });
  });

  async function startServer(rpcCall: (method: string, payload: any) => Promise<any>) {
    server = createControlServer({
      rpcCall,
      homeDir: home,
      reconcileWaitMs: 3_000,
      verifyInternal: (v) => v === SECRET,
    });
    port = await listen(server);
  }

  it("无/错内部凭据一律 401", async () => {
    const { rpcCall } = fakeRpc(home, {}, new Set());
    await startServer(rpcCall);
    expect((await post(port, "/session/delete", { sessionId: "session-a" }, { "content-type": "application/json" })).status).toBe(401);
    expect((await post(port, "/session/delete", { sessionId: "session-a" }, { ...authed, "x-dsh-internal": "nope" })).status).toBe(401);
  });

  it("cancel confirms idle for the window subtree without deleting history or stopping unrelated sessions", async () => {
    const running = new Set(["session-a", "session-b", "session-c"]);
    const { rpcCall } = fakeRpc(home, { "session-a": undefined, "session-b": "session-a", "session-c": undefined }, running);
    await startServer(rpcCall);
    const res = await post(port, "/session/cancel", { sessionId: "session-a" });
    expect(res.status).toBe(200);
    expect(running).toEqual(new Set(["session-c"]));
    expect(existsSync(path.join(home, "sessions", "proj", "session-a"))).toBe(true);
  });

  it("cancel failure is explicit and never deletes history", async () => {
    const { rpcCall } = fakeRpc(home, { "session-a": undefined }, new Set(["session-a"]));
    await startServer(async (method, args) => {
      if (method === "session/cancel") throw new Error("cancel unavailable");
      return rpcCall(method, args);
    });
    const res = await post(port, "/session/cancel", { sessionId: "session-a" });
    expect(res.status).toBe(500);
    expect(res.body.error).toContain("cancel unavailable");
    expect(existsSync(path.join(home, "sessions", "proj", "session-a"))).toBe(true);
  });

  it("missing native listing cannot be mistaken for an idle runtime", async () => {
    await startServer(async () => ({}));
    const res = await post(port, "/sessions/cancel", {});
    expect(res.status).toBe(500);
    expect(res.body.error).toContain("unavailable");
  });

  it("路径不符 404,请求体非法 400", async () => {
    const { rpcCall } = fakeRpc(home, {}, new Set());
    await startServer(rpcCall);
    expect((await post(port, "/nope", { sessionId: "session-a" })).status).toBe(404);
    expect((await post(port, "/session/delete", {})).status).toBe(400);
  });

  it("删除目标及全部后代:停写入方、移除目录、索引对账", async () => {
    const parents = {
      "session-a": undefined,
      "session-b": "session-a", // fork 子会话
      "session-c": undefined, // 无关会话
    } as Record<string, string | undefined>;
    const running = new Set(["session-a"]);
    const { rpcCall, cancelled } = fakeRpc(home, parents, running);
    await startServer(rpcCall);

    const res = await post(port, "/session/delete", { sessionId: "session-a" });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(new Set(res.body.deleted as string[])).toEqual(new Set(["session-a", "session-b"]));
    expect(res.body.indexReconciled).toBe(true);
    // 写入方已停
    expect(cancelled).toEqual(["session-a"]);
    // 目录移除:目标与后代删,无关会话保留
    expect(existsSync(path.join(home, "sessions", "proj", "session-a"))).toBe(false);
    expect(existsSync(path.join(home, "sessions", "proj", "session-b"))).toBe(false);
    expect(existsSync(path.join(home, "sessions", "proj", "session-c"))).toBe(true);
  });

  it("未知会话(列表与磁盘都没有)返回 404", async () => {
    const { rpcCall } = fakeRpc(home, { "session-c": undefined }, new Set());
    await startServer(rpcCall);
    const res = await post(port, "/session/delete", { sessionId: "session-zzz" });
    expect(res.status).toBe(404);
  });

  it("collectDeleteSet 传递收集多代后代", async () => {
    const rpcCall = async (method: string) => {
      if (method !== "session/list") throw new Error("unexpected");
      return {
        items: [
          { sessionId: "session-a" },
          { sessionId: "session-b", parentSessionId: "session-a" },
          { sessionId: "session-d", parentSessionId: "session-b" },
          { sessionId: "session-e", parentSessionId: "session-c" },
        ],
      };
    };
    const { set } = await collectDeleteSet(rpcCall, "session-a");
    expect([...set].sort()).toEqual(["session-a", "session-b", "session-d"]);
  });

  it("removeSessionDirs 只移除匹配目录,sessions 根缺失时安全返回", async () => {
    const removed = await removeSessionDirs(home, new Set(["session-a", "session-zzz"]));
    expect(removed).toEqual(["session-a"]);
    const empty = await removeSessionDirs(path.join(home, "no-such-home"), new Set(["session-a"]));
    expect(empty).toEqual([]);
  });
});
