import { VaultStore } from "@/lib/vault/store";
import { vaultPath, dbPath } from "@/lib/env";
import { readQuantityProgress, writeQuantityProgress } from "@/lib/goals/quantity-progress";
import { factErrorResponse, FactInputError } from "@/lib/vault/records";

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    return Response.json(await readQuantityProgress(new VaultStore(vaultPath()), params.get("goalRel") ?? "", params.has("limit") ? Number(params.get("limit")) : undefined));
  } catch (error) { return factErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const input = await request.json().catch(() => { throw new FactInputError("Invalid JSON"); });
    return Response.json(await writeQuantityProgress(new VaultStore(vaultPath()), input, dbPath()));
  } catch (error) { return factErrorResponse(error); }
}
