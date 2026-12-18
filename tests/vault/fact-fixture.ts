import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DailyNotes as Notes } from "@/lib/vault/daily";
import { applyFact, type ApplyFactInput } from "@/lib/vault/intake";
import type { VaultStore } from "@/lib/vault/store";

/** Existing read/notes fixtures seed facts through the production intake boundary. */
export class DailyNotes extends Notes {
  constructor(private readonly fixtureStore: VaultStore) { super(fixtureStore); }

  private async apply(input: ApplyFactInput) {
    const dir = await mkdtemp(path.join(tmpdir(), "fact-fixture-"));
    try { return await applyFact(this.fixtureStore, path.join(dir, "index.db"), input); }
    finally { await rm(dir, { recursive: true, force: true }); }
  }

  async checkHabit(date: string, id: string, done: boolean, note?: string, source?: string) {
    await this.apply({ kind: "habit", date, id, done, note, source });
  }

  async addQuantity(date: string, id: string, value: number, mode: "supplement" | "extra" = "supplement") {
    return (await this.apply({ kind: "quantity", date, id, value, mode })).total!;
  }
}
