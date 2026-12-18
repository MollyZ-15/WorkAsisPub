import { loadEnvConfig } from "@next/env";
import { vaultPath } from "../lib/env";
import { VaultStore } from "../lib/vault/store";
import { migrateHabitLinks } from "../lib/goals/migrate-habit-links";

/**
 * habit.goal → 目标 sources 一次性迁移(spec §9)。
 * 用法: npx tsx scripts/migrate-habit-links.ts --dry-run | --apply
 */
async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--dry-run", "--apply"].includes(args[0])) {
    throw new Error("Usage: npx tsx scripts/migrate-habit-links.ts [--dry-run | --apply]");
  }
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const report = await migrateHabitLinks(new VaultStore(vaultPath()), {
    dryRun: args[0] === "--dry-run",
  });
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
