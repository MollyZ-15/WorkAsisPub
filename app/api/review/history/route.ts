import { VaultStore } from "@/lib/vault/store";
import { vaultPath } from "@/lib/env";
import { reviewHistory } from "@/lib/review/generate";
import { parseDomainFilter } from "@/lib/mode";
import { ignisUrl } from "@/lib/work/learning/ignis-url";

/** GET /api/review/history?domain= — 历史周/月复盘列表(只读查看入口,按域)。 */
export async function GET(request: Request) {
  const domain = parseDomainFilter(new URL(request.url).searchParams.get("domain"));
  if (domain === null || domain === "all")
    return Response.json({ error: "Invalid domain" }, { status: 400 });
  const items = await reviewHistory(new VaultStore(vaultPath()), domain);
  return Response.json({ items, ignisUrl: ignisUrl() });
}
