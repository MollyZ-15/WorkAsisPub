/**
 * 任务书本地改动后的即时尽力推送:读 mapping,本地有变更立即写苹果;
 * 无 mapping / 未配置 / 无变更直接返回。由 app/api/taskbook 路由 fire-and-forget 调用。
 */
import { existsSync } from "node:fs";
import { appDbPath } from "../env";
import { bbdcVault } from "../bbdc/runtime";
import { resolveString } from "../settings/credentials";
import { readTaskbook } from "../taskbook/store";
import { VaultStore } from "../vault/store";
import { createCaldavClient } from "./client";
import { getMapping, openCaldavDb, readCaldavState, snapshotHashOf, deleteMapping } from "./mapping";
import { pushLocalChange } from "./sync";

export async function caldavPushNow(planIds: string[]): Promise<void> {
  if (!planIds.length) return;
  const db = appDbPath();
  if (!existsSync(db)) return;
  const mdb = openCaldavDb(db);
  try {
    const mappings = planIds
      .map((id) => getMapping(mdb, id))
      .filter((m): m is NonNullable<typeof m> => m?.kind === "event");
    if (!mappings.length) return;
    const username = resolveString(db, "calendar", "username", "CALDAV_USERNAME");
    const appPassword = resolveString(db, "calendar", "appPassword", "CALDAV_APP_PASSWORD");
    if (!username || !appPassword) return;

    const store = new VaultStore(bbdcVault(db));
    const snap = await readTaskbook(store);
    const state = readCaldavState(db);
    if (state.paused) return;
    const collections = state.collections ?? [];
    const client = await createCaldavClient({ username, appPassword });
    const log = () => {};
    for (const mapping of mappings) {
      if (!state.selectedCollections?.includes(mapping.collectionUrl) ||
          !collections.some((c) => c.url === mapping.collectionUrl && c.kind === "event")) continue;
      const plan = snap.document.plans.find((p) => p.id === mapping.planId);
       if (!plan) {
         if (mapping.direction !== "pushed") continue;
         if (mapping.recurrenceId === null) {
          await client.deleteObject(mapping.objectHref.split("#")[0], mapping.etag);
        }
        deleteMapping(mdb, mapping.planId);
         continue;
       }
       if (snapshotHashOf(plan) === mapping.snapshotHash) continue;
      await pushLocalChange(client, mdb, plan, mapping, "event", log);
    }
  } finally {
    mdb.close();
  }
}
