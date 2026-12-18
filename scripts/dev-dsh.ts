import { createRequire } from "node:module";
import path from "node:path";

const requireFromProject = createRequire(path.resolve("package.json"));
process.env.DSH_BIN ??= requireFromProject.resolve("@deepseek-ai/dsh/lib/bin.js");
process.env.DSH_HOME = path.resolve(process.env.DSH_HOME ?? "data/dsh");
const workspace = path.join(process.env.DSH_HOME, "runtime");
process.env.DSH_WORKSPACE = workspace;
process.env.WORKASIS_DEFAULT_WORKSPACE = workspace;
process.env.WORKASIS_LOCAL_VAULT_WORKSPACE = "1";

// Runtime startup must never load rules from the selected vault as its cwd.
void import("../server/dsh-runtime.mjs");
