import React from "react";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { VaultStore } from "@/lib/vault/store";
import { deleteHabitDef, upsertHabitDef } from "@/lib/habits/definitions";
import Dashboard from "@/components/dashboard/Dashboard";
import HabitsCard from "@/components/dashboard/HabitsCard";

vi.mock("server-only", () => ({}));

it("counts only available habits in the dashboard denominator", async () => {
  const root = await mkdtemp(join(tmpdir(), "dashboard-availability-"));
  vi.stubEnv("VAULT_PATH", root);
  vi.stubEnv("DATABASE_PATH", join(root, "index.db"));
  vi.stubEnv("APP_DB_PATH", join(root, "app.db"));
  try {
    const store = new VaultStore(root);
    await upsertHabitDef(store, { name: "Active" });
    await upsertHabitDef(store, { name: "Archived", archived: true });
    const deleted = await upsertHabitDef(store, { name: "Deleted" });
    await deleteHabitDef(store, deleted.id);
    const page = await Dashboard({ domain: "life" });
    const visit = (node: React.ReactNode): number | undefined => {
      for (const child of React.Children.toArray(node)) {
        if (!React.isValidElement<{ total?: number; children?: React.ReactNode }>(child)) continue;
        if (child.type === HabitsCard) return child.props.total;
        const total = visit(child.props.children);
        if (total !== undefined) return total;
      }
    };
    expect(visit(page)).toBe(1);
  } finally { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); }
});
