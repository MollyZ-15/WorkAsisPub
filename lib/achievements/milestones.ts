import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import path from "node:path";
import dayjs from "dayjs";
import type { VaultStore } from "../vault/store";
import { parseFrontmatter, serializeFrontmatter } from "../vault/frontmatter";
import { listGoals } from "../goals/goals";
import { goalProgress } from "../goals/progress";
import { parseMetricSource } from "../goals/metric-source";
import { readHabitDefs } from "../habits/definitions";
import { readQuantityDefs } from "../quantities/definitions";
import { effectiveQuantityRecords, quantityHistory } from "../quantities/history";
import { habitStats, rebuildIndex } from "../stats/habits";
import { openDb } from "../stats/db";
import { nextAchievementColor, type AchievementMilestone } from "./achievements";
import { textImage } from "./image";
import { createEntityId } from "../identity";
import { IndexRefreshError } from "../vault/records";
import { readDailyFrontmatter } from "../vault/daily-snapshot";

const STATE = "Personal/achievement-milestones.json";
const tiers = { percent: [25, 50, 75, 100], count: [5, 10, 30, 50, 80, 100], streak: [7, 14, 30, 60, 100] };
type Observation = { entityId: string; kind: AchievementMilestone["kind"]; value: number; config: string; title: string; unit: string; goal?: string; habit?: string };
type Award = { milestone: AchievementMilestone; title: string; date: string; goal?: string; habit?: string };
type State = { version: 1; earned: string[]; pending: Award[]; excluded: string[]; baseline?: Array<[string, Observation]>; baselineMode?: "settings" | "progress" };
const queues = new Map<string, Promise<unknown>>();
const active = new AsyncLocalStorage<string>();
const settingsWrites = new Set<string>();

async function observe(store: VaultStore, today: string): Promise<Map<string, Observation>> {
  // The caller's index is only a projection and may be empty, stale, or broken.
  // Build an independent authoritative snapshot without modifying that index.
  const dbPath = path.join(store.rootPath, ".cache", "achievement-index.sqlite");
  const daily = await readDailyFrontmatter(store);
  await rebuildIndex(store, dbPath, undefined, daily);
  const result = new Map<string, Observation>();
  const put = (item: Observation) => result.set(`${item.kind}:${item.entityId}`, item);
  const linked = new Set<string>();
  for (const goal of (await listGoals(store)).goals) {
    let entityId = goal.taskbookGoalId ?? parseFrontmatter(await store.readFile(goal.rel)).data.achievement_goal_id;
    if (entityId === undefined) {
      await store.updateText(goal.rel, (raw, exists) => {
        if (!exists) throw new Error("Goal disappeared before identity assignment");
        const { data, body } = parseFrontmatter(raw);
        entityId = data.taskbook_goal_id ?? data.achievement_goal_id ?? createEntityId("g");
        if (!data.taskbook_goal_id) data.achievement_goal_id = entityId;
        return serializeFrontmatter(data, body);
      }, { checked: true });
    }
    if (typeof entityId !== "string" || goal.mode === "direction" || !goal.metric) continue;
    const source = parseMetricSource(goal.metric.source);
    const progress = await goalProgress(store, dbPath, goal, today, "life", daily);
    if (progress.target <= 0 || progress.note) continue;
    if (source.kind === "habit" || source.kind === "quantity") for (const term of source.terms) linked.add(term.name);
    if (goal.status !== "active") continue;
    put({ entityId, kind: "percent", value: progress.value * 100,
      config: JSON.stringify([goal.metric, goal.start, goal.end, goal.year, goal.mode, goal.status]), title: goal.title, unit: "%", goal: goal.title });
  }
  const db = openDb(dbPath);
  try {
    for (const habit of await readHabitDefs(store)) {
      if (habit.archived || habit.deleted) continue;
      const stats = habitStats(dbPath, habit.id, "year", today);
      const freq = habit.freq ?? "daily";
      const unit = habit.weekdays?.length || habit.monthdays?.length ? "次" : freq === "daily" ? "天" : typeof freq === "number" || freq.type === "weekly" ? "周" : "月";
      put({ entityId: habit.id, kind: "streak", value: stats.currentStreak, config: JSON.stringify([freq, habit.weekdays, habit.monthdays]), title: habit.name, unit, habit: habit.id });
      if (!linked.has(habit.id) && !(habit.quantity && linked.has(habit.quantity))) {
        const { n } = db.prepare("SELECT COUNT(*) AS n FROM habit_checks WHERE habit = ? AND done = 1 AND date <= ?").get(habit.id, today) as { n: number };
        put({ entityId: habit.id, kind: "count", value: n, config: "count", title: habit.name, unit: "次", habit: habit.id });
      }
    }
  } finally { db.close(); }
  for (const quantity of await readQuantityDefs(store)) {
    if (quantity.archived || linked.has(quantity.id)) continue;
    const value = effectiveQuantityRecords(await quantityHistory(store, quantity.id, daily), "0001-01-01", "9999-12-31", today).reduce((sum, row) => sum + row.value, 0);
    put({ entityId: quantity.id, kind: "count", value, config: JSON.stringify(quantity.unit), title: quantity.name, unit: quantity.unit ?? "" });
  }
  return result;
}

async function deliver(store: VaultStore, state: State) {
  for (const award of [...state.pending]) {
    const rel = `Personal/Achievements/milestone-${createHash("sha256").update(award.milestone.key).digest("hex")}.md`;
    await store.updateTextAsync(rel, async (raw, exists) => {
      if (exists) return raw;
      return serializeFrontmatter({ ...award, type: award.milestone.kind === "percent" ? "goal" : "manual", note: "", image: textImage(award.title, "", await nextAchievementColor(store)) }, "\n");
    }, { checked: true });
    state.earned.push(award.milestone.key);
    state.pending = state.pending.filter(item => item.milestone.key !== award.milestone.key);
    await store.updateText(STATE, () => JSON.stringify(state) + "\n", { checked: true });
  }
}

/** Domain boundary, outside VaultStore's writer queue. Nested operations share it. */
export async function withMilestones<T>(store: VaultStore, job: () => Promise<T>, index?: string, settingsOnly: boolean | "delete" | "delete-goal" = false, preflight?: () => Promise<T | undefined>, needsObservation?: () => boolean | Promise<boolean>): Promise<T> {
  const root = store.rootPath;
  if (active.getStore() === root) return job();
  // Deletion may win VaultStore admission against a settings edit; that edit
  // validates current references inside its checked write. Facts still serialize.
  if (settingsOnly === "delete" && settingsWrites.has(root)) return job();
  const run = (queues.get(root) ?? Promise.resolve()).catch(() => {}).then(() => active.run(root, async () => {
    const early = await preflight?.();
    if (early !== undefined) return early;
    if (settingsOnly === "delete" || settingsOnly === "delete-goal") return job();
    if (settingsOnly) settingsWrites.add(root);
    const state: State = JSON.parse(await store.readFile(STATE) || '{"version":1,"earned":[],"pending":[],"excluded":[]}');
    if (state.version !== 1 || !Array.isArray(state.earned) || !Array.isArray(state.pending) || !Array.isArray(state.excluded)) throw new Error("Invalid milestone state");
    await deliver(store, state);
    if (!state.baseline && needsObservation && !(await needsObservation())) return job();
    const today = dayjs().format("YYYY-MM-DD");
    let before: Map<string, Observation>;
    try { before = await observe(store, today); }
    catch (error) {
      // Preserve the fact writer's post-save IndexRefreshError contract.
      if (index) return job();
      throw error;
    }
    // Recover settings by excluding the current reached tiers, not by treating
    // their old baseline as progress. Missing modes from older journals fail safe.
    if (state.baseline && state.baselineMode === "progress") before = new Map(state.baseline);
    for (const [id, observation] of before) for (const threshold of tiers[observation.kind]) {
      const key = `${id}:${threshold}`;
      if (observation.value >= threshold && !state.excluded.includes(key)) state.excluded.push(key);
    }
    state.baseline = [...before];
    state.baselineMode = settingsOnly ? "settings" : "progress";
    await store.updateText(STATE, () => JSON.stringify(state) + "\n", { checked: true });
    let result: T;
    try { result = await job(); }
    catch (error) {
      if (error instanceof IndexRefreshError) throw error;
      delete state.baseline;
      delete state.baselineMode;
      await store.updateText(STATE, () => JSON.stringify(state) + "\n", { checked: true });
      throw error;
    }
    const after = await observe(store, today);
    for (const [id, observation] of after) {
      const previous = before.get(id);
      if (settingsOnly || !previous || previous.config !== observation.config) {
        for (const threshold of tiers[observation.kind]) if (observation.value >= threshold) state.excluded.push(`${id}:${threshold}`);
        continue;
      }
      for (const threshold of tiers[observation.kind]) {
        const key = `${id}:${threshold}`;
        if (previous.value >= threshold || observation.value < threshold || state.earned.includes(key) || state.excluded.includes(key)) continue;
        const milestone: AchievementMilestone = { key, entityId: observation.entityId, kind: observation.kind, threshold, unit: observation.unit };
        state.pending.push({ milestone, title: observation.kind === "percent" ? `${observation.title} ${threshold}%` : `${observation.title} ${observation.kind === "streak" ? "连续" : "累计"}${threshold}${observation.unit}`, date: today,
          ...(observation.goal ? { goal: observation.goal } : {}), ...(observation.habit ? { habit: observation.habit } : {}) });
      }
    }
    delete state.baseline;
    delete state.baselineMode;
    await store.updateText(STATE, () => JSON.stringify(state) + "\n", { checked: true });
    await deliver(store, state);
    return result;
  }));
  queues.set(root, run);
  try { return await run; } finally {
    if (settingsOnly) settingsWrites.delete(root);
    if (queues.get(root) === run) queues.delete(root);
  }
}
