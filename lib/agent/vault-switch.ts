import { activeAiExecutions, activeRuntimeExecutions, activeSessionExecutions, vaultContext } from "./vault-context";
import { appDbPath } from "@/lib/env";
import { cancelDesktopSdk, desktopSdkEnabled } from "./desktop-sdk";
import { getAiEnabled } from "@/lib/settings/ai";

export async function cancelNativeExecutions(sessionId?: string): Promise<void> {
  const secret = process.env.DSH_INTERNAL_SECRET;
  if (!secret) throw new Error("AI 控制凭据未配置，无法确认取消");
  const base = (process.env.DSH_CONTROL_URL ?? "http://127.0.0.1:3083").replace(/\/$/, "");
  const response = await fetch(`${base}/${sessionId ? "session" : "sessions"}/cancel`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-dsh-internal": secret },
    body: JSON.stringify({ sessionId }),
    signal: AbortSignal.timeout(12_000),
  });
  const body = await response.json();
  if (!response.ok || body.ok !== true) throw new Error(body.error ?? "AI 取消未确认");
  if (sessionId) {
    if (!Array.isArray(body.sessions) || !body.sessions.includes(sessionId) || body.sessions.some((id: unknown) => typeof id !== "string")) throw new Error("AI 子会话取消未确认");
    const deadline = Date.now() + 5000;
    while (activeSessionExecutions(appDbPath(), body.sessions)) {
      if (Date.now() >= deadline) throw new Error("会话写入尚未完成，请稍后重试关闭");
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const confirmed = await fetch(`${base}/session/cancel`, {
      method: "POST", headers: { "content-type": "application/json", "x-dsh-internal": secret },
      body: JSON.stringify({ sessionId }), signal: AbortSignal.timeout(12_000),
    });
    if (!confirmed.ok) throw new Error("会话最终排空未确认，请重试");
  }
}

export async function drainVaultExecutions(db: string, cancel = cancelNativeExecutions, waitMs = 15_000): Promise<void> {
  // An initialized native runtime can own jobs between model/tool leases.
  if (desktopSdkEnabled()) await cancelDesktopSdk();
  const native = !desktopSdkEnabled() && (activeRuntimeExecutions(db) > 0 ||
    (process.env.AGENT_BACKEND === "dsh" && !!vaultContext(db).generation && getAiEnabled(db)));
  if (native) await cancel();
  const deadline = Date.now() + waitMs;
  while (activeAiExecutions(db)) {
    if (Date.now() >= deadline) throw new Error("旧目录执行未确认结束，保留原目录；请确认 AI runtime 状态后重试。未知 lease 不会自动清除");
    await new Promise(resolve => setTimeout(resolve, Math.min(100, waitMs)));
  }
  // A tool admitted just before the barrier may have registered a job while
  // the first drain was enumerating. With admissions drained, repeat once.
  if (native) await cancel();
}
