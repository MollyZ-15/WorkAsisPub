import { createEntityId, isEntityId } from "@/lib/identity";
import { HabitDefinitionConflictError, HabitDefinitionError } from "@/lib/habits/definitions";
import type { VaultStore } from "@/lib/vault/store";

export function quantitySyncKey(config: Pick<QuantitySyncConfig, "source">): string {
  return config.source;
}
export interface QuantitySyncConfig {
  source: "bbdc"; start: string; end: string; habit?: string;
  lastSuccessAt?: string; error?: string;
}
export interface QuantityDefinition { id: string; name: string; unit?: string; archived?: boolean; goalRel?: string; goalId?: string; creationOperation?: { id: string; payloadHash: string }; allowNegative?: boolean; mode?: "manual" | "sync"; sync?: QuantitySyncConfig; excludedRecordIds?: string[] }
const REL = "Personal/quantities.json";

function parse(raw: string | null): { quantities: QuantityDefinition[]; [key: string]: unknown } {
  if (raw === null) return { quantities: [] };
  try {
    const document = JSON.parse(raw);
    if (!document || !Array.isArray(document.quantities)) throw new Error("Invalid container");
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const item of document.quantities) {
      if (!item || !isEntityId(item.id, "q") || typeof item.name !== "string" || !item.name.trim() ||
          ids.has(item.id) || names.has(item.name) ||
           (item.unit !== undefined && typeof item.unit !== "string") ||
            (item.goalRel !== undefined && (typeof item.goalRel !== "string" || !/^Personal\/Goals\/\d{4}\/[^/\\]+\.md$/.test(item.goalRel))) ||
            (item.goalId !== undefined && !isEntityId(item.goalId, "g")) ||
            (item.creationOperation !== undefined && (!item.creationOperation || typeof item.creationOperation.id !== "string" || typeof item.creationOperation.payloadHash !== "string")) ||
           (item.allowNegative !== undefined && typeof item.allowNegative !== "boolean") ||
            (item.mode !== undefined && item.mode !== "manual" && item.mode !== "sync") ||
            (item.excludedRecordIds !== undefined && (!Array.isArray(item.excludedRecordIds) || item.excludedRecordIds.some((id: unknown) => typeof id !== "string" || !id))) ||
           (item.sync !== undefined && (!item.sync || item.sync.source !== "bbdc" || typeof item.sync.start !== "string" || typeof item.sync.end !== "string" || (item.sync.habit !== undefined && !isEntityId(item.sync.habit, "h")))) ||
          (item.archived !== undefined && typeof item.archived !== "boolean")) throw new Error("Invalid quantity definition");
      ids.add(item.id);
      names.add(item.name);
    }
    return document;
  } catch (error) { throw new HabitDefinitionError(`Invalid quantity definitions: ${(error as Error).message}`); }
}

export async function readQuantityDefs(store: VaultStore): Promise<QuantityDefinition[]> {
  return parse(await store.readTextIfExists(REL)).quantities;
}

export async function upsertQuantityDef(store: VaultStore, input: Omit<QuantityDefinition, "id"> & { id?: string }): Promise<QuantityDefinition> {
  const { withMilestones } = await import("../achievements/milestones");
  return withMilestones(store, () => saveQuantityDefinition(store, input), undefined, true);
}

async function saveQuantityDefinition(store: VaultStore, input: Omit<QuantityDefinition, "id"> & { id?: string }): Promise<QuantityDefinition> {
  if (typeof input.name !== "string" || !input.name.trim() || (input.id !== undefined && !isEntityId(input.id, "q"))) throw new HabitDefinitionError("Invalid quantity definition");
  let result!: QuantityDefinition;
  await store.updateText(REL, (raw, exists) => {
    const document = parse(exists ? raw : null);
    const index = document.quantities.findIndex(item => item.id === input.id);
    if (input.id && index < 0) throw new HabitDefinitionConflictError("Quantity does not exist");
    if (index >= 0 && document.quantities[index].goalRel && input.goalRel !== undefined && document.quantities[index].goalRel !== input.goalRel) throw new HabitDefinitionConflictError("Quantity belongs to another goal owner");
    if (index >= 0 && document.quantities[index].goalId && input.goalId !== undefined && document.quantities[index].goalId !== input.goalId) throw new HabitDefinitionConflictError("Quantity belongs to another goal entity");
    if (document.quantities.some((item, i) => i !== index && item.name === input.name.trim())) throw new HabitDefinitionConflictError("Duplicate quantity name");
    result = { ...(index < 0 ? {} : document.quantities[index]), ...input,
      id: input.id ?? createEntityId("q", new Set(document.quantities.map(item => item.id))), name: input.name.trim() };
    if (index < 0) document.quantities.push(result); else document.quantities[index] = result;
    const next = JSON.stringify(document, null, 2) + "\n";
    parse(next);
    return next;
  }, { checked: true });
  return result;
}
