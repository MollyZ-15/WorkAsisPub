import { auth } from "@/auth";
import { VaultStore } from "@/lib/vault/store";
import { vaultPath } from "@/lib/env";
import { mutateTravel, visibleTravel } from "@/lib/travel/store";
import { searchRegions, suggestRegions } from "@/lib/travel/catalog";
import { isSameOrigin } from "@/lib/same-origin";
export const runtime = "nodejs";
/** 严格命中足够多时不给相近建议,避免误导;译名差异靠它兜底 */
function search(query: string) {
  const regions = searchRegions(query.slice(0, 200));
  const suggestions =
    regions.length < 5
      ? suggestRegions(query.slice(0, 200)).filter(
          (r) => !regions.some((hit) => hit.id === r.id),
        )
      : [];
  return { regions, suggestions };
}
export async function GET(request: Request) {
  if (!(await auth()))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  const query = new URL(request.url).searchParams.get("q");
  return Response.json(
    query === null ? await visibleTravel(new VaultStore(vaultPath())) : search(query),
    { headers: { "Cache-Control": "no-store" } },
  );
}
export async function POST(request: Request) {
  if (!(await auth()))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSameOrigin(request))
    return Response.json({ error: "Cross-site request" }, { status: 403 });
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new Error("Expected object");
    return Response.json(await mutateTravel(new VaultStore(vaultPath()), body));
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Save failed" },
      { status: 400 },
    );
  }
}
