import { VaultStore } from "@/lib/vault/store";
import { vaultPath } from "@/lib/env";
import { FactInputError, factErrorResponse } from "@/lib/vault/records";
import { libraryProgressSettings, previewLibraryProgress, confirmLibraryProgress, reconcileLibraryProgress, pauseLibraryProgress } from "@/lib/library/progress";

export async function GET() {
  try { return Response.json(await libraryProgressSettings(new VaultStore(vaultPath()))); }
  catch (error) { return factErrorResponse(error); }
}
export async function POST(request: Request) {
  try {
    const input = await request.json().catch(() => { throw new FactInputError("Invalid JSON"); });
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new FactInputError("Invalid request");
    const store = new VaultStore(vaultPath());
    if (input.action === "preview") {
      if (typeof input.goalRel !== "string" || !input.goalRel) throw new FactInputError("Select a reading goal");
      return Response.json(await previewLibraryProgress(store, input.goalRel));
    }
    if (input.action === "confirm") {
      if (typeof input.token !== "string" || !input.token) throw new FactInputError("Preview token required");
      await confirmLibraryProgress(store, input.token);
    } else if (input.action === "sync") await reconcileLibraryProgress(store);
    else if (input.action === "pause") await pauseLibraryProgress(store);
    else throw new FactInputError("Invalid action");
    return Response.json(await libraryProgressSettings(store));
  } catch (error) { return factErrorResponse(error); }
}
