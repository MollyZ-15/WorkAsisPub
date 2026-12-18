import { isEntityId } from "../identity";
import { parseFrontmatter, serializeFrontmatter } from "../vault/frontmatter";
import { VaultStore } from "../vault/store";
import { listGoals, parseGoal } from "./goals";
import { parseMetricSource } from "./metric-source";

/**
 * habit.goal 收敛迁移(spec §9):关联只在目标侧声明。
 * 逐条处理 habits.json 里残留 goal 键的习惯:
 * 1. 链接目标的主指标已是 habit:<该习惯> → 天然一致,只删字段;
 * 2. 主指标是别的 → 往目标 sources 追加 habit:<该习惯>(去重);
 * 3. title-only 且重名 / 链接无法解析 → ambiguous,不动,报告列出人工指认。
 * dryRun 只出报告;正式执行自动备份(vault/.workasis-backups)。
 */

export interface MigrationReport {
  moved: Array<{ habit: string; goal: string; as: "primary" | "contribution" }>;
  ambiguous: Array<{ habit: string; link: string; candidates: string[] }>;
  alreadyConsistent: string[];
}

const HABITS_REL = "Personal/habits.json";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 读取 habits.json 原始列表(容错容器形状;损坏抛错,fail-closed)。 */
async function readRawHabits(store: VaultStore): Promise<{
  document: unknown;
  list: Array<Record<string, unknown> & { id: string; name: string }>;
}> {
  const raw = await store.readTextIfExists(HABITS_REL);
  if (raw === null) return { document: { habits: [] }, list: [] };
  const document: unknown = JSON.parse(raw);
  const list = Array.isArray(document)
    ? document
    : isRecord(document) && Array.isArray(document.habits)
      ? document.habits
      : null;
  if (!list || list.some((h) => !isRecord(h) || typeof h.name !== "string" || h.name === "" || !isEntityId(h.id, "h"))) {
    throw new Error("Invalid habit definitions: invalid or duplicate habit id");
  }
  if (new Set(list.map((h) => (h as { id: string }).id)).size !== list.length) {
    throw new Error("Invalid habit definitions: invalid or duplicate habit id");
  }
  return { document, list: list as Array<Record<string, unknown> & { id: string; name: string }> };
}

export async function migrateHabitLinks(
  store: VaultStore,
  options: { dryRun: boolean }
): Promise<MigrationReport> {
  const { document, list } = await readRawHabits(store);
  const { goals } = await listGoals(store);
  const report: MigrationReport = { moved: [], ambiguous: [], alreadyConsistent: [] };

  /** 本次正式执行需要往这些目标 rel 追加的 sources。 */
  const appends = new Map<string, Set<string>>();
  const stripGoal = new Set<string>();

  for (const habit of list) {
    const link = habit.goal;
    if (typeof link !== "string" || link === "") continue;
    const name = habit.name;
    const target = link.replace(/^\[\[|\]\]$/g, "").replace(/\.md$/, "");

    const byRel = goals.find((g) => g.rel.replace(/\.md$/, "") === target);
    const byTitle = goals.filter((g) => g.title === target);
    const goal = byRel ?? (byTitle.length === 1 ? byTitle[0] : undefined);
    if (goal === undefined) {
      report.ambiguous.push({
        habit: name,
        link,
        candidates: byTitle.map((g) => g.rel.replace(/\.md$/, "")).sort(),
      });
      continue;
    }

    const source = `habit:${habit.id}`;
    const metric = parseMetricSource(goal.metric?.source ?? "");
    const isPrimary =
      metric.kind === "habit" && metric.terms.some((t) => t.name === habit.id);
    const alreadyContribution = (goal.sources ?? []).includes(source);

    if (isPrimary || alreadyContribution) {
      report.alreadyConsistent.push(name);
    } else {
      report.moved.push({
        habit: name,
        goal: goal.rel.replace(/\.md$/, ""),
        as: "contribution",
      });
      const set = appends.get(goal.rel) ?? new Set<string>();
      set.add(source);
      appends.set(goal.rel, set);
    }
    stripGoal.add(name);
  }

  if (options.dryRun) return report;

  for (const [rel, sources] of appends) {
    await store.updateText(
      rel,
      (raw, exists) => {
        if (!exists) throw new Error(`目标已不存在: ${rel}`);
        parseGoal(rel, raw); // 损坏目标 fail-closed,不写
        const { data, body } = parseFrontmatter(raw);
        const existing = Array.isArray(data.sources)
          ? data.sources.filter((s): s is string => typeof s === "string")
          : [];
        data.sources = [...new Set([...existing, ...sources])];
        return serializeFrontmatter(data, body);
      },
      { checked: true, backup: true }
    );
  }

  if (stripGoal.size > 0) {
    await store.updateText(
      HABITS_REL,
      () => {
        for (const habit of list) {
          if (stripGoal.has(habit.name)) delete habit.goal;
        }
        return JSON.stringify(document, null, 2) + "\n";
      },
      { checked: true, backup: true }
    );
  }

  return report;
}
