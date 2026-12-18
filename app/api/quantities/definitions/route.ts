import { VaultStore } from "@/lib/vault/store";
import { vaultPath } from "@/lib/env";
import { readQuantityDefs, upsertQuantityDef } from "@/lib/quantities/definitions";
import { factErrorResponse, FactInputError } from "@/lib/vault/records";

export async function GET() {
  try { return Response.json({ quantities: await readQuantityDefs(new VaultStore(vaultPath())) }); }
  catch (error) { return factErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => { throw new FactInputError("Expected JSON"); });
    if (!body || typeof body !== "object" || Array.isArray(body) || body.id !== undefined || typeof body.name !== "string") throw new FactInputError("Expected quantity name");
    const quantity = await upsertQuantityDef(new VaultStore(vaultPath()), { name: body.name, unit: body.unit });
    return Response.json({ quantity }, { status: 201 });
  } catch (error) { return factErrorResponse(error); }
}
