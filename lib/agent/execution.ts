import path from "node:path";
import { appDbPath, vaultPath } from "@/lib/env";
import {
  acquireAiExecution,
  releaseAiExecution,
  vaultContext,
} from "./vault-context";

/** Both external MCP and internal DSH participate in the vault-switch drain. */
export async function withAiBusinessExecution<T>(
  run: () => Promise<T>,
  sessionId?: string,
): Promise<T> {
  const file = appDbPath();
  if (vaultContext(file).root !== path.resolve(vaultPath()))
    throw new Error("当前目录 AI 尚未初始化，请重新保存数据位置");
  const lease = acquireAiExecution(file, sessionId, "next-write");
  try {
    return await run();
  } finally {
    releaseAiExecution(file, lease);
  }
}
