import { createHash } from "node:crypto";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "@/lib/vault/daily";
import { getGateway, type AgentGateway } from "@/lib/agent/gateway";
import { collectStructured, type StructuredOptions } from "@/lib/agent/structured-consumer";
import { loadPromptTemplate, renderPrompt } from "@/lib/agent/prompts";
import { createTypedAchievement } from "./achievements";
import type { Domain } from "@/lib/mode";
import {
  addCandidate,
  getCandidate,
  getMeta,
  listPending,
  markStatus,
  setMeta,
  type AchievementCandidate,
} from "./pending";

/**
 * 成就提取(spec §4.4):
 * - AI 提取:写入触发/一键补扫调用 `extractDateIfChanged`,按天 hash 去抖,
 *   AI 判断值得提取的成就事件,进待确认队列;
 * - 目标达成由进度写入自动记录，不再生成候选;
 * - 上墙 = createTypedAchievement 落 vault;忽略 = 记录 fingerprint 不再提议;
 * - 未确认不写 vault。
 */

function normalize(s: string): string {
  return s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

/** 去重键:目标类按目标名(达成一次后不再提议),AI 类按规范化标题。 */
export function fingerprintFor(
  kind: "ai" | "goal",
  title: string,
  goal?: string,
): string {
  if (kind === "goal") return `goal:${normalize(goal ?? title)}`;
  return `ai:${normalize(title)}`;
}

export interface AiExtracted {
  title: string;
  note: string;
  goal?: string;
  habit?: string;
}

/** 从 AI 回复中宽容解析 JSON 数组;解析失败返回 [](视为无成就)。 */
function parseAiExtractedOrThrow(raw: string): AiExtracted[] {
  const m = /\[[\s\S]*\]/.exec(raw);
  if (m === null) throw new Error("模型未返回有效成就候选");
  let arr: unknown;
  try {
    arr = JSON.parse(m[0]);
  } catch {
    throw new Error("模型未返回有效成就候选");
  }
  if (!Array.isArray(arr)) throw new Error("模型未返回有效成就候选");
  const out: AiExtracted[] = [];
  for (const item of arr) {
    if (typeof item !== "object" || item === null) continue;
    const { title, note, goal, habit } = item as Record<string, unknown>;
    if (typeof title !== "string" || title.trim() === "") continue;
    out.push({
      title: title.trim(),
      note: typeof note === "string" ? note.trim() : "",
      ...(typeof goal === "string" && goal.trim() !== ""
        ? { goal: goal.trim() }
        : {}),
      ...(typeof habit === "string" && habit.trim() !== ""
        ? { habit: habit.trim() }
        : {}),
    });
  }
  if (arr.length && !out.length) throw new Error("模型未返回有效成就候选");
  return out;
}

export function parseAiExtracted(raw: string): AiExtracted[] {
  try { return parseAiExtractedOrThrow(raw); } catch { return []; }
}

/** AI 提取:扫指定日期的小记,值得提取的成就事件入待确认队列。 */
export async function extractFromNotes(
  store: VaultStore,
  appDb: string,
  date: string,
  gateway: AgentGateway = getGateway(),
  options: StructuredOptions = {},
  requireValid = false,
): Promise<AchievementCandidate[]> {
  const { notes } = await new DailyNotes(store).readDay(date);
  if (notes.trim() === "") return [];
  const raw = await collectStructured(
    gateway,
    "ach-extract",
    renderPrompt(await loadPromptTemplate(store, "achievement-extract"), {
      date,
      notes,
    }), undefined, options
  );
  const out: AchievementCandidate[] = [];
  options.signal?.throwIfAborted();
  const candidates = requireValid ? parseAiExtractedOrThrow(raw) : parseAiExtracted(raw);
  for (const p of candidates.slice(0, 3)) {
    const cand = addCandidate(appDb, {
      kind: "ai",
      title: p.title,
      date,
      note: p.note,
      // 生活侧小记的候选先进入 Life 待确认队列；用户可在上墙时明确选择归属。
      domain: "life",
      source: notes.replace(/\s+/g, " ").trim().slice(0, 120),
      ...(p.goal !== undefined ? { goal: p.goal } : {}),
      ...(p.habit !== undefined ? { habit: p.habit } : {}),
      fingerprint: fingerprintFor("ai", p.title),
    });
    if (cand !== null) out.push(cand);
  }
  return out;
}

export type ExtractOutcome =
  | { kind: "off" }
  | { kind: "empty" }
  | { kind: "unchanged" }
  | { kind: "extracted"; added: number };

function notesHash(notes: string): string {
  return createHash("sha256").update(notes).digest("hex");
}

const hashKey = (date: string): string => `extract_hash:${date}`;

/**
 * 内容驱动的成就提取(取代旧的 21:00 懒 cron):小记为空或内容自上次
 * 提取以来未变则跳过;提取成功才记录 hash——AI 失败不记,下次触发
 * (再次保存/一键补扫)自然重试。
 */
export async function extractDateIfChanged(
  store: VaultStore,
  appDb: string,
  date: string,
  gateway: AgentGateway = getGateway(),
  options: StructuredOptions = {},
): Promise<ExtractOutcome> {
  if (process.env.ACHIEVEMENT_AUTO === "off") return { kind: "off" };
  const { notes } = await new DailyNotes(store).readDay(date);
  if (notes.trim() === "") return { kind: "empty" };
  const hash = notesHash(notes);
  if (getMeta(appDb, hashKey(date)) === hash) return { kind: "unchanged" };
  const added = await extractFromNotes(store, appDb, date, gateway, options, true);
  setMeta(appDb, hashKey(date), hash);
  return { kind: "extracted", added: added.length };
}

/** 上墙:候选落 vault Achievements/(仅此路径写 vault),队列标记 confirmed。 */
export async function confirmCandidate(
  store: VaultStore,
  appDb: string,
  id: string,
  image?: import("./image").ImageInput,
  /** 预览时用户改过的文案和明确选择的归属；缺省沿用候选。 */
  edits?: { title?: string; note?: string; targetDomain?: Domain },
): Promise<AchievementCandidate> {
  const cand = getCandidate(appDb, id);
  if (cand === null) throw new Error(`候选不存在: ${id}`);
  if (cand.status !== "pending") throw new Error(`候选已处理: ${id}`);
  if (cand.kind === "goal") throw new Error("目标成就现在由进度自动记录");
  const title = edits?.title ?? cand.title;
  const note = edits?.note ?? cand.note;
  const domain = edits?.targetDomain ?? cand.domain;
  const parts = [note];
  if (cand.source !== "" && cand.source !== note) {
    parts.push(`> 来源:${cand.source}`);
  }
  await createTypedAchievement(store, {
    image,
    title,
    date: cand.date,
    type: cand.kind,
    note,
    // 仅采用用户明确确认的归属，不根据来源或标题内容推断。
    domain,
    sourceBody: parts.filter((p) => p !== "").join("\n\n"),
    ...(cand.goal !== undefined ? { goal: cand.goal } : {}),
    ...(cand.habit !== undefined ? { habit: cand.habit } : {}),
  });
  markStatus(appDb, id, "confirmed", domain);
  return { ...cand, domain, status: "confirmed" };
}

/** 忽略:丢弃候选并记录 fingerprint,同类不再提议。 */
export function dismissCandidate(
  appDb: string,
  id: string,
): AchievementCandidate {
  const cand = getCandidate(appDb, id);
  if (cand === null) throw new Error(`候选不存在: ${id}`);
  if (cand.status !== "pending") throw new Error(`候选已处理: ${id}`);
  markStatus(appDb, id, "dismissed");
  return { ...cand, status: "dismissed" };
}

export { listPending };
