import path from "node:path";
import { vaultPath } from "@/lib/env";
import { expandHome } from "@/lib/settings/expand-home";
import { readDesktopObsidianVault } from "@/lib/settings/desktop-obsidian";

/**
 * GET /api/vault-name — 当前 vault 的文件夹名。
 * 供客户端拼 obsidian://open?vault=<名字>&file=<rel> 直链(Ignis 未配置时的兜底),
 * Obsidian URI 默认认注册表里的仓库名,即文件夹名。
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const abs = path.resolve(expandHome(vaultPath()));
  const name = path.basename(abs);
  if (process.env.WORKASIS_DESKTOP === "1") {
    const registration = await readDesktopObsidianVault(abs);
    return Response.json({ name, obsidianVaultId: registration.status === "registered" ? registration.vaultId : null }, { headers: { "Cache-Control": "no-store" } });
  }
  return Response.json({ name });
}
