import { appDbPath, vaultPath } from "@/lib/env";
import { VaultStore } from "@/lib/vault/store";
import { extractDateIfChanged } from "./extract";
import type { AgentGateway } from "@/lib/agent/gateway";

/**
 * 小记写入后的异步成就提取入口。fire-and-forget:env 未配置、AI 不可达
 * 等任何失败都静默吞掉——hash 未更新,下次写入或一键补扫自然重试。
 * 由 DailyNotes 经动态 import 调用(lib/vault 不能静态依赖本模块,会循环)。
 */
export function scheduleExtraction(date: string, gateway?: AgentGateway): void {
  void (async () => {
    try {
      await extractDateIfChanged(
        new VaultStore(vaultPath()),
        appDbPath(),
        date,
        gateway,
      );
    } catch {
      // 见上方注释:失败靠 hash 机制兜底,这里绝不影响写入
    }
  })();
}
