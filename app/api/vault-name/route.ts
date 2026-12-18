import path from "node:path";
import { vaultPath } from "@/lib/env";
import { expandHome } from "@/lib/settings/expand-home";

/**
 * GET /api/vault-name — 当前 vault 的文件夹名。
 * 供客户端拼 obsidian://open?vault=<名字>&file=<rel> 直链(Ignis 未配置时的兜底),
 * Obsidian URI 默认认注册表里的仓库名,即文件夹名。
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const abs = path.resolve(expandHome(vaultPath()));
  const name = abs.replace(/\/+$/, "").split("/").pop() ?? "";
  return Response.json({ name });
}
