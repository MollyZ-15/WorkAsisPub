import { createHash } from "node:crypto";
import { listAchievements } from "@/lib/achievements/achievements";
import { readTaskbook } from "@/lib/taskbook/store";
import { toShanghaiDate } from "@/lib/caldav/time";
import type { VaultStore } from "@/lib/vault/store";
import { evidenceSchema, type Evidence, type Period } from "./schema";
import type { z } from "zod";
import type { manualSchema } from "./schema";
import { assertScopedPath } from "./scope";
import { taskbookRel, reviewsRoot } from "@/lib/domain-data";
import { reviewKindOf, reviewWeekDates, relForReviewId } from "@/lib/review/period";
import dayjs from "dayjs";
import {naturalChunks} from "./writing-pack";
import { listGoals } from "@/lib/goals/goals";
import { goalsRoot } from "@/lib/domain-data";

export async function writingGoals(store: VaultStore) {
  await assertScopedPath(store, goalsRoot("work"));
  const { goals, parseErrors } = await listGoals(store,"work");
  return { goals: goals.map(g=>({ key:g.taskbookGoalId ?? g.rel, rel:g.rel, id:g.taskbookGoalId, title:g.title, category:g.category || "未分类" })), warnings:parseErrors.length ? [`${parseErrors.length} 个工作目标无法读取`] : [] };
}
// Long records are segmented, not silently discarded. Each piece carries a distinct source id and the original reference.
function sourcePieces(input: Omit<Evidence,"id">): Evidence[] {
  if(input.text.length<=12000) return [makeSource(input)];
  const parts=naturalChunks(input.text,10000).filter(t=>t.trim());
  return parts.map((text,i)=>makeSource({...input,label:input.label.slice(0,450)+`（片段 ${i+1}/${parts.length}）`,text}));
}

function makeSource(input: Omit<Evidence, "id">): Evidence {
  return evidenceSchema.parse({ ...input, id: createHash("sha256").update(JSON.stringify(input)).digest("hex") });
}
export function inPeriod(date: string, period: Period) {
  return date >= period.from && date <= period.to;
}

/** Work-classified achievements are eligible even if originally extracted from Life.
 * Never include achievement body: it can contain an entire private diary. */
export async function collectEvidence(store: VaultStore, period: Period, goalKeys: string[] = []) {
  await Promise.all([assertScopedPath(store, "Personal/Achievements"), assertScopedPath(store, taskbookRel("work"))]);
  const [wall, taskbook] = await Promise.all([listAchievements(store), readTaskbook(store, "work")]);
  const sources: Evidence[] = [];
  const catalogue=await writingGoals(store);
  const selected=catalogue.goals.filter(g=>goalKeys.includes(g.key));
  if(selected.length!==goalKeys.length) throw new Error("所选工作目标已变化，请重新选择");
  const warnings: string[] = [...catalogue.warnings];
  if (wall.parseErrors.length) warnings.push(`${wall.parseErrors.length} 条成就文件无法解析，请在成就墙核对遗漏。`);
  for (const a of wall.achievements) {
    if (a.domain !== "work" || !inPeriod(a.date, period)) continue;
    if(goalKeys.length && !selected.some(g=>g.id && g.id===a.milestone?.entityId)) continue;
    const bound=catalogue.goals.find(g=>g.id && g.id===a.milestone?.entityId);
    try { sources.push(...sourcePieces({ kind: "achievement", date: a.date, label: a.title,...(bound?{goal:{key:bound.key,title:bound.title}}:{}),
      ref: a.rel, text: [a.title, a.note].filter(Boolean).join("\n") })); }
    catch { warnings.push(`成就「${a.title}」过长或格式错误，可手工摘录。`); }
  }
  let undated = 0;
  for (const t of taskbook.document.plans) {
    if (t.state !== "done") continue;
    if (goalKeys.length && (!t.goal || t.goal.disconnected || !selected.some(g=>g.rel===t.goal?.rel && g.id===t.goal?.id))) continue;
    const time = new Date(t.completedAt ?? "");
    if (!Number.isFinite(time.getTime())) { undated++; continue; }
    const date = toShanghaiDate(time);
    if (!inPeriod(date, period)) continue;
    const bound=t.goal&&!t.goal.disconnected?catalogue.goals.find(g=>g.rel===t.goal?.rel&&g.id===t.goal?.id):undefined;
    try { sources.push(...sourcePieces({ kind: "task", date, label: t.title,...(bound?{goal:{key:bound.key,title:bound.title}}:{}), ref: `工作任务书#${t.id}`,
      text: [t.title, t.notes].filter(Boolean).join("\n") })); }
    catch { warnings.push(`任务「${t.title}」过长或格式错误，可手工摘录。`); }
  }
  // Confirmed Work reviews are vault files, not the unconfirmed review draft DB.
  const reviews = reviewsRoot("work");
  await assertScopedPath(store, reviews);
  for (const ref of goalKeys.length ? [] : await store.listFiles(reviews)) {
    if (!ref.endsWith(".md")) continue;
    const id = ref.split("/").at(-1)!.slice(0, -3);
    const kind = reviewKindOf(id);
    if (!kind || relForReviewId(id, "work") !== ref) continue;
    const week = kind === "week" ? reviewWeekDates(id) : [];
    const start = kind === "week" ? week[0] : kind === "month" ? id + "-01" : id + "-01-01";
    const end = kind === "week" ? week.at(-1)! : kind === "month" ? dayjs(start).endOf("month").format("YYYY-MM-DD") : id + "-12-31";
    if (start < period.from || end > period.to) continue; // cross-period reports cannot silently become current facts
    await assertScopedPath(store, ref);
    const raw = await store.readFile(ref);
    if (!raw.trim()) continue;
    try { sources.push(...sourcePieces({ kind: "review", date: end, label: `工作复盘 ${id}（${start}–${end}）`, ref, text: raw })); }
    catch { warnings.push(`复盘「${id}」过长或格式错误，可手工摘录。`); }
  }
  if (undated) warnings.push(`${undated} 条已完成任务没有可核验的完成日期，未自动计入本期。`);
  sources.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  if(goalKeys.length) warnings.push("仅纳入有明确目标标识的工作记录；未关联目标的复盘和成就未自动归入。");
  return { sources, warnings, goals: catalogue.goals.map(({key,title,category})=>({key,title,category})) };
}
export async function selectEvidence(store: VaultStore, period: Period, ids: string[], manual: z.infer<typeof manualSchema>[]) {
  if (new Set(ids).size !== ids.length) throw new Error("重复来源");
  const { sources } = await collectEvidence(store, period);
  const selected = ids.map(id => {
    const found = sources.find(s => s.id === id);
    if (!found) throw new Error("来源已变化或超出本期，请重新载入");
    return found;
  });
  for (const source of manual) {
    if (!inPeriod(source.date, period)) throw new Error("手工摘录日期必须在本期范围内");
    selected.push(makeSource({ ...source, kind: "manual", ref: "本人手工提供：" + source.label }));
  }
  const unique = [...new Map(selected.map(s => [s.id, s])).values()];
  if (!unique.length || unique.length > 30 || unique.reduce((sum, s) => sum + s.text.length, 0) > 70_000)
    throw new Error("请选择 1–30 条来源，总正文不超过 7 万字；过多可分批整理。");
  return unique;
}
export const HISTORY_ROOTS = ["Work/绩效", "Work/各种获奖"] as const;
export async function styleFiles(store: VaultStore) {
  await Promise.all(HISTORY_ROOTS.map(r => assertScopedPath(store, r)));
  const files = (await Promise.all(HISTORY_ROOTS.map(r => store.listFiles(r)))).flat().filter(rel =>
    /\.(md|txt)$/i.test(rel) && !rel.split("/").some(part => part.startsWith(".") || part === "assets" || part === "AI草稿"));
  return files.sort();
}
export async function loadStyles(store: VaultStore, refs: string[]) {
  if (!refs.length) return [];
  const available = new Set(await styleFiles(store));
  if (new Set(refs).size !== refs.length || refs.some(ref => !available.has(ref))) throw new Error("历史参考文件已变化，请重新选择");
  const styles = [];
  for (const ref of refs) {
    await assertScopedPath(store, ref);
    const raw = await store.readFile(ref);
    if (raw.length > 12_000) throw new Error("历史参考文件过长，请粘贴需要参考的短段落");
    styles.push({ ref, text: raw });
  }
  return styles;
}
