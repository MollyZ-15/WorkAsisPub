import { timingSafeEqual } from "node:crypto";
import { appDbPath } from "@/lib/env";
import { getAiEnabled, getAiEpoch } from "@/lib/settings/ai";
import { vaultContext } from "@/lib/agent/vault-context";

/**
 * GET /api/internal/ai-policy — 供 dsh 认证代理轮询(容器间网络)。
 * 只认共享密钥 x-dsh-internal;密钥未配置时一律 401(fail-closed)。
 * 返回 { enabled, epoch }:enabled=false 时代理拒绝执行类 RPC;
 * epoch 变化时代理掐断全部已建立连接。
 */
export async function GET(request: Request) {
  const secret = process.env.DSH_INTERNAL_SECRET ?? "";
  const presented = request.headers.get("x-dsh-internal") ?? "";
  const a = Buffer.from(presented);
  const b = Buffer.from(secret);
  if (secret === "" || a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = appDbPath();
  return Response.json(
    { enabled: getAiEnabled(db) && vaultContext(db).ready && !vaultContext(db).switching, epoch: getAiEpoch(db) },
    { headers: { "cache-control": "no-store" } },
  );
}
