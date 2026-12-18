/**
 * dsh 侧全局开关观察器:轮询 Next 的 /api/internal/ai-policy,
 * 向认证代理注入 allowWhileDisabled 判断,并处理两类过渡:
 * - 纪元变化 → 掐断全部已建立连接(撤销)
 * - 开→关过渡 → 掐断连接并取消所有运行中的会话(阻止后台继续执行)
 *
 * 轮询失败 fail-closed:视为 disabled,但保留最后一次已知纪元,
 * 待 Next 恢复后再按新纪元补掐。
 *
 * 执行类 RPC 黑名单(关闭时拒绝,其余放行——原生设置/连接测试/历史读取可用):
 *   session/prompt, session/updateQueue, session/fork, session/create
 */

const EXECUTION_DENY_LIST = new Set([
  "/api/session/prompt",
  "/api/session/updateQueue",
  "/api/session/fork",
  "/api/session/create",
]);

export function isExecutionRequest(req) {
  const path = (req.url ?? "").split("?")[0];
  return req.method === "POST" && EXECUTION_DENY_LIST.has(path);
}

/**
 * @param {object} opts
 * @param {string} opts.policyUrl
 * @param {string} opts.internalSecret
 * @param {() => void} [opts.onRevoked]
 * @param {() => void} [opts.onDisabled]
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {number} [opts.intervalMs]
 * @param {(method: string, request: unknown) => Promise<any>} [opts.rpcCall]
 * @param {Pick<Console, "log" | "warn">} [opts.logger]
 */
export function createPolicyWatcher({
  policyUrl,
  internalSecret,
  onRevoked,
  onDisabled,
  fetchImpl = fetch,
  intervalMs = 3000,
  rpcCall,
  logger = console,
}) {
  let enabled = false; // 生效态,启动即 fail-closed
  let reportedEnabled = false; // 服务端最近一次上报态(网络失败不改写)
  let epoch;
  let timer;

  async function cancelRunningSessions() {
    if (rpcCall === undefined) return;
    try {
      const list = await rpcCall("session/list", {});
      const running = (list?.items ?? []).filter((s) => s.running === true);
      for (const s of running) {
        try {
          await rpcCall("session/cancel", { sessionId: s.sessionId });
        } catch (error) {
          logger.warn?.(`[dsh-policy] 取消会话 ${s.sessionId} 失败: ${error.message}`);
        }
      }
      if (running.length > 0) logger.log?.(`[dsh-policy] 已取消 ${running.length} 个运行中会话`);
    } catch (error) {
      logger.warn?.(`[dsh-policy] 枚举运行中会话失败: ${error.message}`);
    }
  }

  async function poll() {
    let policy;
    try {
      const res = await fetchImpl(policyUrl, {
        headers: { "x-dsh-internal": internalSecret },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      policy = await res.json();
      if (!Number.isSafeInteger(policy?.epoch) || policy.epoch < 0) throw new Error("Invalid revocation epoch");
    } catch {
      onDisabled?.();
      enabled = false; // Next 不可达视为关;上报态与纪元保留,恢复后再比对
      return;
    }
    const nextEnabled = policy.enabled === true;
    const nextEpoch = policy.epoch;
    if (epoch !== undefined && nextEpoch !== epoch) onRevoked?.();
    if (reportedEnabled && !nextEnabled) {
      onDisabled?.();
      await cancelRunningSessions();
    }
    reportedEnabled = nextEnabled;
    enabled = nextEnabled;
    epoch = nextEpoch;
  }

  return {
    /** 注入认证代理的 allowWhileDisabled。 */
    allowWhileDisabled: (req) => {
      if (enabled) return Promise.resolve(true);
      return Promise.resolve(!isExecutionRequest(req));
    },
    poll,
    start() {
      void poll();
      timer = setInterval(() => void poll(), intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer !== undefined) clearInterval(timer);
    },
    /** 测试/诊断用。 */
    state: () => ({ enabled, epoch }),
  };
}
