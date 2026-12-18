/**
 * dsh 内部控制服务:容器内监听(不发布到宿主机),仅接受 x-dsh-internal 服务凭据。
 *
 * 负责原生会话的永久删除——dsh 0.1.2-rc.1 只有 archive(隐藏)没有删除 RPC:
 *   1. 运行中的会话先 session/cancel(停止写入方)
 *   2. 按 parentSessionId 收集 fork/子代理后代,一并删除
 *   3. 移除 DSH_HOME/sessions/<project>/<session-id>/ 持久化目录
 *   4. 派生索引(session-query sqlite)按持久化清单自动对账;轮询 session/list
 *      确认索引行已清除后返回
 *
 * 只删原生会话历史;已完成的领域写入与备份不受影响(见计划全局约束)。
 */
import http from "node:http";
import path from "node:path";
import { readdir, rm } from "node:fs/promises";

/** 收集删除集合:目标会话 + 全部后代(parentSessionId 链)。 */
export async function collectDeleteSet(rpcCall, rootId) {
  const list = await rpcCall("session/list", {});
  if (!Array.isArray(list?.items)) throw new Error("Native session list unavailable");
  const items = list.items;
  const set = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const item of items) {
      const parent = item.parentSessionId;
      if (typeof parent === "string" && set.has(parent) && !set.has(item.sessionId)) {
        set.add(item.sessionId);
        grew = true;
      }
    }
  }
  return { set, items };
}

export async function cancelSessions(rpcCall, rootId, waitMs = 10_000, blockSessions = async () => {}) {
  const deadline = Date.now() + waitMs;
  const bounded = (method, args) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Cancellation confirmation timed out; execution state unknown")), Math.max(1, deadline - Date.now()));
    Promise.resolve().then(() => rpcCall(method, args)).then(resolve, reject).finally(() => clearTimeout(timer));
  });
  for (;;) {
    const { set, items } = await collectDeleteSet(bounded, rootId);
    await blockSessions(rootId ? [...set] : items.map(item => item.sessionId), !rootId);
    if (!Array.isArray(items) || items.some(item => typeof item.running !== "boolean")) throw new Error("Native execution state unknown");
    if (rootId && !items.some(item => item.sessionId === rootId)) throw new Error("Native session unknown");
    const running = items.filter(item => item.running && (!rootId || set.has(item.sessionId)));
    if (!running.length) return rootId ? [...set] : items.map(item => item.sessionId);
    for (const item of running) await bounded("session/cancel", { sessionId: item.sessionId });
    if (Date.now() >= deadline) throw new Error("Cancellation confirmation timed out; execution state unknown");
    await new Promise(resolve => setTimeout(resolve, Math.min(100, Math.max(1, deadline - Date.now()))));
  }
}

/** 移除 sessions 根下匹配的会话目录;返回实际移除的 id。 */
export async function removeSessionDirs(homeDir, sessionIds) {
  const root = path.join(homeDir, "sessions");
  const removed = [];
  let projects;
  try {
    projects = await readdir(root, { withFileTypes: true });
  } catch {
    return removed; // 还没有任何持久化会话
  }
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    const projectDir = path.join(root, project.name);
    let entries;
    try {
      entries = await readdir(projectDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !sessionIds.has(entry.name)) continue;
      await rm(path.join(projectDir, entry.name), { recursive: true, force: true });
      removed.push(entry.name);
    }
  }
  return removed;
}

/**
 * @param {object} opts
 * @param {(method: string, request: unknown) => Promise<any>} opts.rpcCall 经认证代理的服务端 RPC
 * @param {(headerValue: string | undefined) => boolean} opts.verifyInternal 内部凭据校验
 * @param {string} opts.homeDir DSH_HOME
 * @param {Pick<Console, "log" | "warn">} [opts.logger]
 * @param {number} [opts.reconcileWaitMs] 等待派生索引对账的上限
 */
export function createControlServer({ rpcCall, verifyInternal, homeDir, logger = console, reconcileWaitMs = 10_000, blockSessions = async () => {} }) {
  return http.createServer(async (req, res) => {
    const send = (status, obj) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(obj));
    };
    if (!verifyInternal(req.headers["x-dsh-internal"])) return send(401, { error: "unauthorized" });
    const url = (req.url ?? "").split("?")[0];
    if (req.method !== "POST" || !["/session/delete", "/session/cancel", "/sessions/cancel"].includes(url)) return send(404, { error: "not found" });

    let raw = "";
    for await (const chunk of req) raw += chunk;
    let sessionId;
    try {
      sessionId = JSON.parse(raw).sessionId;
    } catch {
      return send(400, { error: "invalid json" });
    }
    if (url !== "/sessions/cancel" && (typeof sessionId !== "string" || sessionId === "")) return send(400, { error: "sessionId required" });

    try {
      if (url !== "/session/delete") {
        const sessions = await cancelSessions(rpcCall, url === "/sessions/cancel" ? undefined : sessionId, reconcileWaitMs, blockSessions);
        return send(200, { ok: true, sessions });
      }
      const { set, items } = await collectDeleteSet(rpcCall, sessionId);
      const knownRoot = items.some((s) => s.sessionId === sessionId);

      // 先停写入方:取消删除集合内运行中的会话
      for (const item of items) {
        if (item.running !== true || !set.has(item.sessionId)) continue;
        try {
          await rpcCall("session/cancel", { sessionId: item.sessionId });
        } catch (error) {
          logger.warn?.(`[dsh-control] 取消会话 ${item.sessionId} 失败: ${error.message}`);
        }
      }

      const removedDirs = await removeSessionDirs(homeDir, set);
      if (!knownRoot && !removedDirs.includes(sessionId)) {
        return send(404, { error: "unknown session", deleted: [] });
      }

      // 等派生索引(session-query)按持久化清单对账,确认索引行与子会话记录清除
      const deadline = Date.now() + reconcileWaitMs;
      let remaining = [...set];
      while (remaining.length > 0 && Date.now() < deadline) {
        const list = await rpcCall("session/list", {});
        const visible = new Set((list?.items ?? []).map((s) => s.sessionId));
        remaining = [...set].filter((id) => visible.has(id));
        if (remaining.length > 0) await new Promise((r) => setTimeout(r, 250));
      }

      logger.log?.(`[dsh-control] 永久删除会话:${removedDirs.length} 个目录,索引残留 ${remaining.length}`);
      send(200, { ok: true, deleted: [...set], removedDirs, indexReconciled: remaining.length === 0 });
    } catch (error) {
      send(500, { error: String(error?.message ?? error) });
    }
  });
}
