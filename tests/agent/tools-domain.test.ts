import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { agentTools, runAgentTool } from "@/lib/agent/tools";
import { readTaskbook } from "@/lib/taskbook/store";
import { VaultStore } from "@/lib/vault/store";
import { upsertGoal } from "@/lib/goals/goals";

let vaultDir: string;
let dataDir: string;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "tools-domain-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "tools-domain-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  process.env.APP_DB_PATH = path.join(dataDir, "app.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.APP_DB_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

describe("AI 工具按域隔离(D8)", () => {
  it("work 会话的工具清单不含 life-only 工具", () => {
    const lifeNames = agentTools("life").map((t) => t.name);
    const workNames = agentTools("work").map((t) => t.name);
    for (const name of ["check_habit", "uncheck_habit", "add_quantity", "append_note", "add_travel_visit", "query_travel", "remove_travel_visit", "query_stats"]) {
      expect(lifeNames).toContain(name);
      expect(workNames).not.toContain(name);
    }
    for (const name of ["add_plan_item", "toggle_plan_item", "quick_add_inbox", "move_item_to_day"]) {
      expect(workNames).toContain(name);
    }
  });

  it("work 会话执行 life-only 工具被拒绝", async () => {
    await expect(runAgentTool("check_habit", { habit: "x" }, "work")).rejects.toThrow("不属于当前域");
    await expect(runAgentTool("append_note", { text: "x" }, "work")).rejects.toThrow("不属于当前域");
  });

  it("work 会话的任务工具落在 Work/taskbook.json,life 侧不可见", async () => {
    await upsertGoal(new VaultStore(vaultDir), { year: 2026, title: "工作目标", status: "active", metric: { source: "plans" } }, { create: true }, "work");
    await runAgentTool("add_plan_item", { id: "2026-10-10", content: "出 POC", goal: "工作目标" }, "work");
    const work = await readTaskbook(new VaultStore(vaultDir), "work");
    expect(work.document.plans.map((p) => p.title)).toEqual(["出 POC"]);
    expect(work.document.plans[0].goal?.rel).toBe("Work/Goals/2026/工作目标.md");
    const life = await readTaskbook(new VaultStore(vaultDir), "life");
    expect(life.document.plans).toEqual([]);
  });

  it("work 会话关联 life 目标报未找到", async () => {
    await upsertGoal(new VaultStore(vaultDir), { year: 2026, title: "生活目标", status: "active" }, { create: true });
    await expect(
      runAgentTool("add_plan_item", { id: "2026-10-10", content: "跨域任务", goal: "生活目标" }, "work"),
    ).rejects.toThrow("未找到目标");
  });
});
