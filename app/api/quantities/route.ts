import { VaultStore } from "@/lib/vault/store";
import { dbPath, vaultPath } from "@/lib/env";
import { applyFact, type ApplyFactInput } from "@/lib/vault/intake";
import { factErrorResponse, FactInputError } from "@/lib/vault/records";

export const runtime = "nodejs";

/** Manual totals only: the caller retains one operationId per logical action. */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => { throw new FactInputError("Expected JSON"); });
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new FactInputError("Expected object");
    const { date, operationId, expectedValue, name, mode, value, historicalHabitId } = body;
    const store = new VaultStore(vaultPath());
    const result = await applyFact(store, dbPath(), { date, operationId, expected: expectedValue, kind: "quantity", id: name, mode, value, historicalHabitId } as ApplyFactInput);
    return Response.json(result);
  } catch (error) { return factErrorResponse(error); }
}
