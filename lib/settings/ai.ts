import type { JWT } from "next-auth/jwt";
import { readEpoch, readSetting, writeSetting, bumpEpoch } from "./app-settings";

/**
 * AI 全局开关与撤销纪元,落 app.db 的 app_settings 表(读写见 app-settings)。
 * 默认关闭:关闭时保留手动功能与已有数据,认证代理拒绝新的执行类 RPC,
 * 但原生设置与显式连接测试保持可用。
 * 纪元:退出登录/显式撤销时 +1,代理轮询发现纪元变化即掐断全部已建立连接。
 */

const ENABLED_KEY = "ai.enabled";
const EPOCH_KEY = "ai.epoch";
const EPOCH_LABEL = "Invalid AI revocation epoch";

export function getAiEnabled(dbPath: string): boolean {
  return readSetting(dbPath, ENABLED_KEY) === "1";
}

export function setAiEnabled(dbPath: string, enabled: boolean): void {
  writeSetting(dbPath, ENABLED_KEY, enabled ? "1" : "0");
}

export function getAiEpoch(dbPath: string): number {
  return readEpoch(dbPath, EPOCH_KEY, EPOCH_LABEL);
}

export function bumpAiEpoch(dbPath: string): number {
  return bumpEpoch(dbPath, EPOCH_KEY, EPOCH_LABEL);
}

/** Only credential authentication may grant a new epoch; JWT refresh keeps the old grant. */
export function aiSessionJwt(dbPath: string, token: JWT, signingIn: boolean): JWT {
  // Auth.js re-encrypts the cookie on refresh. Keep a per-login stream
  // identity without ever refreshing the revocation epoch.
  if (signingIn) return { ...token, aiEpoch: getAiEpoch(dbPath), dshLogin: crypto.randomUUID() };
  // Parallel refreshes of a pre-upgrade cookie must converge on its signed token ID.
  return token.dshLogin ? token : { ...token, dshLogin: token.jti || crypto.randomUUID() };
}
