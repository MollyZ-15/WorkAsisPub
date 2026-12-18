import { VaultStore } from "@/lib/vault/store";
import { vaultPath, dbPath } from "@/lib/env";
import { factErrorResponse, FactInputError } from "@/lib/vault/records";
import { confirmQuantitySync, fallbackQuantitySync, previewQuantitySync, quantitySyncSettings, updateQuantitySync, type SyncSource } from "@/lib/quantities/sync";
import { loadQuantitySource } from "@/lib/quantities/sync-runtime";
import { bbdcService } from "@/lib/bbdc/runtime";

function sourceOf(value: unknown): SyncSource {
  if (value !== "bbdc") throw new FactInputError("Invalid source");
  return value;
}
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams, source = sourceOf(params.get("source"));
    return Response.json(await quantitySyncSettings(new VaultStore(vaultPath()), source));
  }
  catch (error) { return factErrorResponse(error); }
}
export async function POST(request: Request) {
  try {
    const input = await request.json().catch(() => { throw new FactInputError("Invalid JSON"); });
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new FactInputError("Invalid request");
    const source = sourceOf(input.source), store = new VaultStore(vaultPath());
    if (input.action === "preview") {
      const settings = await quantitySyncSettings(store, source);
      const goal = settings.goals.find(g => g.rel === input.goalRel);
      if (!goal || goal.eligible === false) throw new FactInputError(goal?.reason ?? "Select an eligible goal");
      const legacy = source === "bbdc" ? bbdcService().status().binding : null;
      if (source === "bbdc" && legacy?.quantity !== goal.quantity) throw new FactInputError("请先在原不背单词配置中将写入数量绑定到该目标，连接和习惯配置保持不变。");
      const start = input.start || settings.binding?.sync?.start || goal.start;
      const end = input.end || settings.binding?.sync?.end || goal.end;
      if (typeof start !== "string" || typeof end !== "string") throw new FactInputError("Invalid range");
      return Response.json(await previewQuantitySync(store, { goalRel: goal.rel, habit: input.habit || legacy?.habit, source, start, end }, await loadQuantitySource({ source, start, end })));
    }
    if (input.action === "confirm") {
      if (typeof input.token !== "string" || !input.token) throw new FactInputError("Preview token required");
      const previews = JSON.parse(await store.readFile("Personal/quantity-sync-previews.json") || "[]") as Array<{ token: string; source: SyncSource }>;
      const preview = previews.find(p => p.token === input.token);
      if (preview && preview.source !== source) throw new FactInputError("Preview belongs to another source");
      await confirmQuantitySync(store, input.token, dbPath());
    }
    else if (input.action === "fallback") await fallbackQuantitySync(store, source);
    else if (input.action === "sync") await updateQuantitySync(store, source, loadQuantitySource, dbPath());
    else throw new FactInputError("Invalid action");
    return Response.json(await quantitySyncSettings(store, source));
  } catch (error) { return factErrorResponse(error); }
}
