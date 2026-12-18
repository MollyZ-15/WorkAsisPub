import { loadEnvConfig } from "@next/env";
import { vaultPath } from "../lib/env";
import { migrateVault } from "../lib/vault/migrate";

async function main() {
  const args = process.argv.slice(2);
  if (
    args.some((arg) => !["--apply", "--dry-run"].includes(arg)) ||
    (args.includes("--apply") && args.includes("--dry-run"))
  ) {
    throw new Error("Usage: npm run migrate:vault -- [--dry-run | --apply]");
  }
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const result = await migrateVault(vaultPath(), {
    apply: args.includes("--apply"),
  });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
