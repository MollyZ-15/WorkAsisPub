import { readTaskbook } from "./store";
import { eligibleTaskContributions } from "./contribution-projection";
import type { VaultStore } from "../vault/store";
import { tryAppDbPath } from "../env";
import { listEventPlanIds } from "../caldav/mapping";
import type { Domain } from "../mode";

/** One authority: only explicitly bound, eligible completed roots produce facts. */
export async function taskContributions(store: VaultStore, domain: Domain = "life") {
  const { document } = await readTaskbook(store, domain);
  const db = tryAppDbPath();
  const events = new Set(db && domain === "life" ? listEventPlanIds(db) : []);
  return eligibleTaskContributions(document.plans, events);
}
