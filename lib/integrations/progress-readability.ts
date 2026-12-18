import { AsyncLocalStorage } from "node:async_hooks";
import type { VaultStore } from "../vault/store";
import { FactConflictError } from "../vault/records";
import { assertIntegrationBatchReadable } from "./checked-batch";

// Only the serialized publisher may observe its own intermediate authority.
export const progressPublication = new AsyncLocalStorage<boolean>();
export async function assertQuantityReadable(store: VaultStore, quantity: string) {
  if (progressPublication.getStore()) return;
  await assertIntegrationBatchReadable(store, ["Personal/quantities.json"]);
}
