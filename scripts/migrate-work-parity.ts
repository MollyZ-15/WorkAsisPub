import { loadEnvConfig } from "@next/env";
import { createEntityId } from "../lib/identity";
import { vaultPath } from "../lib/env";
import { VaultStore } from "../lib/vault/store";
import { parseFrontmatter, serializeFrontmatter } from "../lib/vault/frontmatter";
import type { TaskPlan, TaskbookDocument } from "../lib/taskbook/types";

/**
 * work-life-parity D6:旧 work 任务模型 → life 同构模型(domain=work)一次性迁移。
 *
 * - `Work/wiki/项目/prj_*.md` 项目 → `Work/Goals/<year>/<title>.md` 目标
 *   (metric: plans,进度 = 任务完成度;frontmatter 带 migratedFrom)
 * - `Work/taskbook.json`(WorkPlan 无 order)→ life TaskbookDocument(project 引用
 *   → goal 引用,父子/排期/完成态直搬,receipts 清空——旧 operationId 与新命令
 *   体系不同,留着只会误判重放)
 * - 旧文件整体移入 `Work/raw/04-归档/migrated-20261008/`,不删
 *
 * 幂等:taskbook 已是新格式(有 order)则跳过;目标文件已存在则复用其身份。
 * 用法: npx tsx scripts/migrate-work-parity.ts --dry-run | --apply
 */

const OLD_TASKBOOK = "Work/taskbook.json";
const PROJECTS_DIR = "Work/wiki/项目";
const ARCHIVE_DIR = "Work/raw/04-归档/migrated-20261008";

interface OldWorkPlan {
  id: string;
  project: { rel: string; id: string } | null;
  parentId: string | null;
  title: string;
  notes: string;
  schedule: TaskPlan["schedule"];
  state: "todo" | "done";
  completedAt?: string;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--dry-run", "--apply"].includes(args[0])) {
    throw new Error("Usage: npx tsx scripts/migrate-work-parity.ts [--dry-run | --apply]");
  }
  const dryRun = args[0] === "--dry-run";
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const root = vaultPath();
  const store = new VaultStore(root);
  console.log(`vault: ${root} (${dryRun ? "dry-run" : "apply"})`);

  const raw = await store.readTextIfExists(OLD_TASKBOOK);
  if (raw === null) {
    console.log("无 Work/taskbook.json,无需迁移。");
    return;
  }
  const old = JSON.parse(raw) as { version: number; plans: OldWorkPlan[]; order?: unknown; receipts?: Record<string, unknown> };
  if (old.order !== undefined) {
    console.log("Work/taskbook.json 已是新格式(含 order),无需迁移。");
    return;
  }
  const year = new Date().getFullYear();

  // 1. 项目 → 目标(已存在则复用 taskbook_goal_id)。
  // 重跑时项目页可能已被上次运行搬进归档——从归档回补(键仍为原始 rel)。
  const liveFiles = (await store.listDir(PROJECTS_DIR)).filter((f) => f.endsWith(".md"));
  const archivedFiles = (await store.listDir(`${ARCHIVE_DIR}/项目`)).filter((f) => f.endsWith(".md") && !liveFiles.includes(f));
  const projectFiles = liveFiles.map((f) => ({ file: f, dir: PROJECTS_DIR }))
    .concat(archivedFiles.map((f) => ({ file: f, dir: `${ARCHIVE_DIR}/项目` })));
  const goalByProjectRel = new Map<string, { rel: string; id: string; title: string }>();
  const created: string[] = [];
  for (const { file, dir } of projectFiles) {
    const projectRel = `${PROJECTS_DIR}/${file}`;
    const { data, body } = parseFrontmatter(await store.readFile(`${dir}/${file}`));
    const title = typeof data.title === "string" && data.title.trim() ? data.title.trim() : file.replace(/\.md$/, "");
    const goalRel = `Work/Goals/${year}/${title.replace(/[\\/]/g, "")}.md`;
    const existing = await store.readTextIfExists(goalRel);
    if (existing !== null) {
      const id = parseFrontmatter(existing).data.taskbook_goal_id;
      if (typeof id !== "string") throw new Error(`${goalRel} 已存在但没有 taskbook_goal_id,请人工核对`);
      goalByProjectRel.set(projectRel, { rel: goalRel, id, title });
      console.log(`复用已有目标: ${goalRel}`);
      continue;
    }
    const id = createEntityId("g");
    goalByProjectRel.set(projectRel, { rel: goalRel, id, title });
    const prjId = file.replace(/\.md$/, "");
    const content = serializeFrontmatter(
      {
        taskbook_policy: "v1",
        taskbook_goal_id: id,
        title,
        status: "active",
        metric: { source: "plans" },
        migratedFrom: prjId,
      },
      `> 由旧「项目」页迁移而来(2026-10-08 work-life 对齐),原始页: [[${prjId}]]\n\n${body}`,
    );
    created.push(goalRel);
    if (!dryRun) await store.updateText(goalRel, () => content, { checked: true });
    console.log(`新建目标: ${goalRel} (${id})`);
  }

  // 2. 任务转换:旧模型子任务 project=null(归属随父),life 模型要求子任务与父同 goal
  // (validatePlans 的 cross-goal 检查)——转换后沿 parentId 链向下传播。
  const plans: TaskPlan[] = old.plans.map((p) => {
    const goal = p.project ? goalByProjectRel.get(p.project.rel) : undefined;
    if (p.project && !goal) console.warn(`⚠ 任务 ${p.id} 引用未知项目 ${p.project.rel},转为无目标任务`);
    return {
      id: p.id,
      goal: goal ? { rel: goal.rel, id: goal.id } : null,
      parentId: p.parentId,
      title: p.title,
      notes: p.notes ?? "",
      schedule: p.schedule,
      state: p.state,
      ...(p.completedAt !== undefined ? { completedAt: p.completedAt } : {}),
    };
  });
  {
    const byId = new Map(plans.map((p) => [p.id, p]));
    let changed = true;
    while (changed) {
      changed = false;
      for (const p of plans) {
        if (p.parentId === null || p.goal !== null) continue;
        const parent = byId.get(p.parentId);
        if (parent?.goal) {
          p.goal = parent.goal;
          changed = true;
        }
      }
    }
  }
  const document: TaskbookDocument = {
    version: 1,
    plans,
    order: { categories: [], goals: {} },
    receipts: {},
  };

  // 3. 写回 + 归档旧文件
  if (!dryRun) {
    const next = JSON.stringify(document, null, 2) + "\n";
    await store.updateText(OLD_TASKBOOK, () => next, { checked: true, backup: true });
    await store.updateText(`${ARCHIVE_DIR}/taskbook.json`, () => raw, { checked: true });
    for (const { file, dir } of projectFiles) {
      if (dir !== PROJECTS_DIR) continue; // 已在归档的不重复搬
      const content = await store.readFile(`${PROJECTS_DIR}/${file}`);
      await store.updateText(`${ARCHIVE_DIR}/项目/${file}`, () => content, { checked: true });
      await store.deleteFile(`${PROJECTS_DIR}/${file}`);
    }
  }
  console.log(`任务: ${plans.length} 条已转换;目标: ${created.length} 新建 / ${goalByProjectRel.size - created.length} 复用;旧文件归档到 ${ARCHIVE_DIR}/`);
  if (dryRun) console.log("(dry-run,未写入任何文件)");
}

void main();
