/**
 * 浮窗地址。`#workasis-root` 让原生侧把工作区建在当前数据目录上；
 * `#workasis-mode` 是**归属**的来源——注入脚本把它作为请求头带上，
 * 代理在建会话时转达给应用，该会话从此只读所在模式的规则文档
 * （spec work-mode/domain-isolation）。放在 hash 里是因为它必须早于
 * 页面的第一次 RPC 就位；之后的模式变化走 postMessage 更新（见 DshPanel）。
 */
import type { Mode } from "@/lib/mode";

export async function loadDshEmbedUrl(
  fetcher: typeof fetch = fetch,
  mode: Mode = "life",
): Promise<string> {
  const response = await fetcher("/api/ai/config", { cache: "no-store" });
  if (!response.ok) throw new Error(`AI config: ${response.status}`);
  const config = await response.json();
  if (!config.enabled || !config.aiSetup?.ready || !config.aiSetup.root?.trim()) {
    throw new Error(config.aiSetup?.error || "Current data location is not ready for AI");
  }
  const url = new URL(config.proxyOrigin);
  url.hash = new URLSearchParams({
    "workasis-root": config.aiSetup.root,
    "workasis-mode": mode,
  }).toString();
  return url.toString();
}
