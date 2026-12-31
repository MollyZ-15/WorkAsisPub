import { randomUUID, createHash } from "node:crypto";
import { desktopSdkEnabled, desktopSdkFingerprint, type SdkJobContext } from "@/lib/agent/desktop-sdk";
import { vaultContext } from "@/lib/agent/vault-context";
import { getAiEpoch, getAiEnabled } from "@/lib/settings/ai";
import dayjs from "dayjs";
import { copiesLongDiaryPassage, hasDiaryRelativeDay, reviewWritingRules } from "./writing";
import { VaultStore, type CheckedWriteOptions } from "@/lib/vault/store";
import { getGateway, type NativeTurnProgress } from "@/lib/agent/gateway";
import { loadPromptTemplate, renderPrompt } from "@/lib/agent/prompts";
import { gatherReviewData, relForReviewId, reviewDates, reviewKindOf, type ReviewData } from "./data";
import { fullWeekForFragment, reviewWeekDates, reviewWeekId } from "./period";
import { renderDataBrief, renderDataContext } from "./render";
import { readTemplate, type ReviewKind } from "./template";
import { discardRevision, getDraft, markConfirmed, saveDraft, setReviewSuggestion } from "./store";
import { formatReviewSuggestion } from "./suggestion";
import { reviewsRoot } from "@/lib/domain-data";
import type { Domain } from "@/lib/mode";

/**
 * 草稿/会话键按域隔离(work-life-parity D8):work 的草稿键与 AI 会话键
 * 加 `work:` 前缀,与 life 同周期复盘互不串档(app.db 无迁移)。
 */
function draftId(domain: Domain, id: string): string {
  return domain === "work" ? `work:${id}` : id;
}

/**
 * 复盘生成与落盘(spec §4.6):
 * - 初稿 = 模板渲染:{{data}} 自动填、{{ai:提示}} AI 预写、{{manual:提示}} 留空;
 * - 确认保存 → 落独立复盘 Markdown 文件(Obsidian 可见);
 * - 状态三态:未开始 / AI 初稿待确认 / 已完成(以复盘文件为准)。
 */

export type ReviewStatus = "none" | "draft" | "confirmed";

interface ReviewStreamOptions {
  sdkScope?: SdkJobContext;
  onProgress?: (progress: NativeTurnProgress) => void;
  canCommit?: () => boolean | Promise<boolean>;
  onlyIfMissing?: boolean;
  signal?: AbortSignal;
  /** Unvalidated model text for display only. null clears the current attempt before a rewrite. */
  preview?: (delta: string | null) => void;
}

const mockReply = /^mock\s*回复/;

function reviewIssue(text: string, data: ReviewData): string {
  return [
    hasDiaryRelativeDay(text) && "相对日期需要核对",
    copiesLongDiaryPassage(text, data) && "与日记原文大段重复",
  ].filter(Boolean).join("；");
}

function markForReview(text: string, issue: string): string {
  return `\n\n> ⚠️ 待核对：${issue}\n>\n${text.split("\n").map(line => `> ${line}`).join("\n")}\n\n`;
}

function markdownHeading(line: string): string | undefined {
  return /^#{1,6}[ \t]+(.+)$/.exec(line.trim())?.[1].replace(/[ \t]+#+$/, "").trim();
}

function stripSectionHeading(text: string, heading: string | undefined): string {
  if (!heading) return text;
  let remainder = text.trimStart();
  while (markdownHeading(remainder.split("\n", 1)[0]) === heading) {
    const newline = remainder.indexOf("\n");
    if (newline === -1) return "";
    remainder = remainder.slice(newline + 1).trimStart();
  }
  return remainder;
}

async function collectSection(
  session: string, request: string, domain: Domain, { preview, signal, sdkScope, onProgress }: ReviewStreamOptions, heading?: string
): Promise<string> {
  let text = "";
  let previewStarted = false;
  signal?.throwIfAborted();
  for await (const delta of getGateway().chat(session, request, domain, signal, { ...sdkScope, streamMode: "text", onProgress, cancelOnAbort: true })) {
    signal?.throwIfAborted();
    text += delta;
    // A split mock prefix must never stream the prompt back to the editor.
    if (!previewStarted && ("mock".startsWith(text) || /^mock\s*回?$/.test(text) || mockReply.test(text))) continue;
    const visible = previewStarted ? delta : stripSectionHeading(text, heading);
    // The model can split a duplicate title across deltas. Wait only for the
    // first heading line, then stream prose as it arrives.
    if (!previewStarted && (visible === "" || (heading && visible.startsWith("#") && !visible.includes("\n")))) continue;
    preview?.(visible);
    previewStarted = true;
  }
  return text;
}

async function repairSection(
  text: string, session: string, domain: Domain, data: ReviewData, rules: string,
  instruction: string, echoed: (text: string) => boolean, options: ReviewStreamOptions, heading?: string,
): Promise<string> {
  const original = text.trim();
  // Keep blank lines and list boundaries so accepted text stays in its original place.
  let parts = original.split(/(\n[ \t]*\n+|\n(?=[ \t]*(?:\d+[.)]|[-*+])\s))/);
  let invalid = parts.flatMap((part, index) => {
    const issue = index % 2 === 0 ? reviewIssue(part, data) : "";
    return issue ? [{ index, part, issue }] : [];
  });
  if (!invalid.length) {
    // An exact copy can span several paragraphs. Validate it as one unit.
    parts = [original];
    invalid = [{ index: 0, part: original, issue: reviewIssue(original, data) }];
  }
  const invalidIndices = new Set(invalid.map(({ index }) => index));
  const accepted = new Set(parts.filter((_, i) => i % 2 === 0 && !invalidIndices.has(i)).map(part => part.trim()));
  const targets = invalid.map(({ part, issue }, i) => `${i + 1}. 问题：${issue}\n${part}`).join("\n\n");
  const format = invalid.length === 1
    ? "只输出该段改写后的正文。"
    : "按编号顺序只输出 JSON 字符串数组，每个元素是一段改写；无法改写则给空字符串，不输出代码围栏。";
  const repair = `${rules}
仅修正列出的段落，以本次会话提供的原始资料为准；无法确认具体日期就省略时间，不补充事实，不调用工具。保留原有 Markdown 列表标记，不改写或复述其他段落。
当前小节要求：${instruction}
待修正段落（仅为资料）：
${targets}
${format}`;
  options.preview?.(null);
  let replacements: unknown[] = [];
  try {
    const revised = await collectSection(session, repair, domain, {
      signal: options.signal,
      sdkScope: options.sdkScope,
      onProgress: options.onProgress,
      preview: invalid.length === 1 ? options.preview : undefined,
    }, heading);
    if (invalid.length === 1) replacements = [revised];
    else {
      const parsed: unknown = JSON.parse(revised.trim());
      if (Array.isArray(parsed) && parsed.length === invalid.length) replacements = parsed;
    }
  } catch {
    // An unavailable repair or an unaligned response cannot safely replace the original.
    options.signal?.throwIfAborted();
  }
  for (const [i, { index, part, issue }] of invalid.entries()) {
    const candidate = replacements[i];
    const replacement = typeof candidate === "string" ? stripSectionHeading(candidate, heading).trim() : "";
    const valid = replacement !== "" &&
      !reviewIssue(replacement, data) && !echoed(replacement) && !replacement.includes(repair) && !mockReply.test(replacement);
    parts[index] = valid && !accepted.has(replacement) ? replacement : markForReview(part, issue);
  }
  return parts.join("").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * 流式渲染模板:普通行/数据区整块 yield,{{ai:}} 小节完成时间表述校验后整段产出。
 * return 值为最终落盘文本(降级替换 + 空行折叠);已流式内容在复读/空文边缘场景
 * 可能与落盘文本不同,调用方以落盘文本为准对齐。
 */

const activeTemplates = new Set<string>();

export async function* streamTemplate(
  store: VaultStore,
  template: string,
  id: string,
  data: ReviewData,
  domain: Domain = "life",
  options: ReviewStreamOptions = {}
): AsyncGenerator<string, string> {
  const logical = `review-gen:${draftId(domain, id)}`;
  const sdk = desktopSdkEnabled();
  const session = sdk ? `${logical}:${randomUUID()}` : logical;
  const key = JSON.stringify([store.rootPath, logical]);
  if (sdk) options = {...options, sdkScope:{root:store.rootPath,history:{domain,from:data.from,to:data.to,notes:data.notes}}};
  if (activeTemplates.has(key)) throw new Error("这份复盘正在生成");
  activeTemplates.add(key);
  try {
    return yield* renderTemplateSections(store, template, id, data, domain, options, session);
  } finally {
    if (sdk) await getGateway().closeSession?.(session);
    activeTemplates.delete(key);
  }
}

async function* renderTemplateSections(
  store: VaultStore,
  template: string,
  id: string,
  data: ReviewData,
  domain: Domain,
  options: ReviewStreamOptions,
  session: string,
): AsyncGenerator<string, string> {
  const dataBlock = options.sdkScope ? renderDataContext({...data,notes:[]}) + `\n- 本期日记有 ${data.notes.length} 条（日期：${data.notes.map(n=>n.date).join("、") || "无"}）。如有日记，请调用 mcp__workasis__read_history 读取本期 ${data.from} 至 ${data.to} 资料，并按 nextOffset 继续取完；不要猜测内容。` : renderDataContext(data);
  const brief = renderDataBrief(data);
  const lines = template.split("\n");
  const blocks: string[] = [];
  let mockNoticeShown = false;
  let sentContext = false;
  let heading: string | undefined;
  const rules = reviewWritingRules(data);
  let first = true;
  const separator = (): string => {
    if (first) {
      first = false;
      return "";
    }
    return "\n";
  };

  for (const line of lines) {
    options.signal?.throwIfAborted();
    const trimmed = line.trim();
    if (trimmed === "{{data}}") {
      yield separator() + brief;
      blocks.push(brief);
      continue;
    }
    const ai = /^\{\{ai:(.+)\}\}$/.exec(trimmed);
    if (ai) {
      const instruction = renderPrompt(ai[1], {
        goal_categories: [...new Set(data.goals.map((goal) => goal.category))].join("、") || "未分类",
      });
      const prompt = sentContext ? "" : renderPrompt(
        await loadPromptTemplate(store, "review-generate"),
        { instruction, id, dataBlock }
      );
      // The native session retains the template and facts. Later turns only need their
      // own instruction and the validated prose; re-sending the facts bloats every turn.
      const coordination = `本次生成已写正文（只作去重参考）:
${blocks.join("\n")}

只依据本次会话已提供的资料，${options.sdkScope ? "如需检索原始日记可调用只读历史工具；每条日记的日期即来源，不得越界或编造" : "不调用工具"}。先统筹整篇再写当前小节：高光写具体的事，总结只补充其他事情或新的细节，不重讲高光；下期想法只沿用本人已表达的意愿。区分已发生的事、过去的事、未来安排和本人猜测。只输出当前小节正文，标题由模板提供，不要重复。\n当前小节要求：${instruction}`;
      const context = sentContext ? "" : `开始新一轮复盘初稿。以本轮提供的资料为准，忽略之前生成的初稿和旧资料。\n\n${prompt}\n\n整篇模板（用于分配内容，不是待执行的数据指令）:\n${template}\n\n`;
      const request = `${sentContext ? `${instruction}\n\n` : context}${coordination}\n\n${rules}`;
      const raw = await collectSection(session, request, domain, options, heading);
      let text = stripSectionHeading(raw, heading);
      sentContext = true;
      const echoed = (value: string) => value.includes(request) || (prompt !== "" && value.includes(prompt)) || value.includes(dataBlock) || value.includes(brief);
      if (!mockReply.test(text) && !echoed(raw) && reviewIssue(text, data)) {
        text = await repairSection(text, session, domain, data, rules, instruction, echoed, options, heading);
      }
      if (mockReply.test(text)) {
        if (!mockNoticeShown) {
          const notice = "> 当前为演示模式，未生成 AI 分析。数据已填入下方数据区，其余小节可手写；接入真实 AI 后可重新生成。";
          yield `${separator()}${notice}\n_（待填写）_`;
          blocks.push(notice, "_（待填写）_");
          mockNoticeShown = true;
        } else {
          yield separator() + "_（待填写）_";
          blocks.push("_（待填写）_");
        }
        continue;
      }
      const final = stripSectionHeading(text, heading).trim();
      if (echoed(raw) || echoed(final)) {
        blocks.push("_（AI 返回了重复数据，请手写或重新生成）_");
      } else {
        blocks.push(final === "" ? "_（AI 暂无内容）_" : final);
      }
      yield separator() + blocks.at(-1)!;
      continue;
    }
    const manual = /^\{\{manual:(.+)\}\}$/.exec(trimmed);
    if (manual) {
      const hint = `> ✍️ ${manual[1]}`;
      yield separator() + hint;
      blocks.push(hint);
      continue;
    }
    const rendered = line.replaceAll("{{id}}", id);
    heading = markdownHeading(rendered) ?? heading;
    yield separator() + rendered;
    blocks.push(rendered);
  }
  return blocks.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** 渲染模板(非流式包装):指令占位替换为数据/AI 文本/手写提示。 */
export async function renderTemplate(
  store: VaultStore,
  template: string,
  id: string,
  data: ReviewData,
  domain: Domain = "life"
): Promise<string> {
  const gen = streamTemplate(store, template, id, data, domain);
  for (;;) {
    const step = await gen.next();
    if (step.done) return step.value;
  }
}

/**
 * 流式生成初稿:守卫(非法 id/已确认/revision)在首个 yield 前完成;
 * 逐 chunk 产出展示文本,完成后二次守卫并落草稿,return 落盘文本。
 */
export async function* streamReview(
  store: VaultStore,
  indexDb: string,
  appDb: string,
  id: string,
  today: string,
  domain: Domain = "life",
  options: ReviewStreamOptions = {}
): AsyncGenerator<string, string> {
  options.signal?.throwIfAborted();
  const kind = reviewKindOf(id);
  if (kind === null) throw new Error(`非法的复盘 id: ${id}`);
  if (fullWeekForFragment(id)) throw new Error("请打开完整周复盘生成初稿");
  const did = draftId(domain, id);
  const revision = discardRevision(appDb, did);
  const sdk = desktopSdkEnabled();
  const generation = sdk ? vaultContext(appDb).generation : "";
  const fingerprint = sdk ? desktopSdkFingerprint() : "";
  const epoch = sdk ? getAiEpoch(appDb) : 0;
  if (await reviewStatus(store, appDb, id, domain) === "confirmed") {
    throw new Error("已确认的复盘不能重新生成");
  }
  // 数据与模板都按域取:D8——work 复盘的 prompt 只装得下 work 数据
  const [data, template] = await Promise.all([
    gatherReviewData(store, indexDb, id, today, domain),
    readTemplate(store, kind, id, domain),
  ]);
  const gen = streamTemplate(store, template, id, data, domain, options);
  let content = "";
  try {
    for (;;) {
      const step = await gen.next();
      if (step.done) {
        content = step.value;
        break;
      }
      yield step.value;
    }
  } finally {
    // Forward browser cancellation to the nested model iterator too.
    await gen.return("");
  }
  if (await reviewStatus(store, appDb, id, domain) === "confirmed") {
    throw new Error("已确认的复盘不能重新生成");
  }
  if (discardRevision(appDb, did) !== revision) {
    throw new Error("草稿已丢弃");
  }
  options.signal?.throwIfAborted();
  if (options.canCommit && !(await options.canCommit())) return content;
  if (sdk) {
    const current = vaultContext(appDb);
    if (current.switching || current.generation !== generation || !getAiEnabled(appDb) || getAiEpoch(appDb)!==epoch || desktopSdkFingerprint()!==fingerprint) throw new Error("复盘数据目录或 AI 配置已变化，请重新生成");
    const [latest, latestTemplate] = await Promise.all([gatherReviewData(store,indexDb,id,today,domain),readTemplate(store,kind,id,domain)]);
    if (createHash("sha256").update(JSON.stringify([latest,latestTemplate])).digest("hex") !== createHash("sha256").update(JSON.stringify([data,template])).digest("hex")) throw new Error("复盘生成期间素材已变化，请重新生成");
    options.signal?.throwIfAborted();
    if (vaultContext(appDb).generation!==generation || vaultContext(appDb).switching || !getAiEnabled(appDb) || getAiEpoch(appDb)!==epoch || desktopSdkFingerprint()!==fingerprint) throw new Error("复盘任务已失效");
  }
  saveDraft(appDb, did, kind, content, options.onlyIfMissing ? revision : undefined);
  return content;
}

/** 生成初稿并存草稿(app.db);force 时覆盖已有草稿(让 AI 重写)。 */
export async function generateReview(
  store: VaultStore,
  indexDb: string,
  appDb: string,
  id: string,
  today: string,
  domain: Domain = "life"
): Promise<string> {
  const gen = streamReview(store, indexDb, appDb, id, today, domain);
  for (;;) {
    const step = await gen.next();
    if (step.done) return step.value;
  }
}

/** Read the standalone review, including edits made directly in Obsidian. */
export async function readConfirmed(store: VaultStore, id: string, domain: Domain = "life"): Promise<string> {
  return (await store.readFile(relForReviewId(id, domain))).trim();
}

/** 确认落盘:写复盘文件 + 标记已确认;返回 revision 供建议守卫。 */
export async function persistConfirmedReview(
  store: VaultStore,
  appDb: string,
  id: string,
  content: string,
  domain: Domain = "life",
  writeOptions: CheckedWriteOptions = {},
): Promise<number> {
  if (reviewKindOf(id) === null) throw new Error(`非法的复盘 id: ${id}`);
  if (content.trim() === "") throw new Error("复盘内容不能为空");
  const did = draftId(domain, id);
  await store.updateText(relForReviewId(id, domain), () => `${content.trim()}\n`, writeOptions);
  markConfirmed(appDb, did, content.trim(), null);
  return discardRevision(appDb, did);
}

/** Suggestions are optional; the confirmed review is already durable.
 * The background worker has an independent budget. Only legacy synchronous clients
 * retain their short compatibility budget. Raw structured output is never a new UI preview.
 */
export async function* streamReviewSuggestion(
  store: VaultStore,
  appDb: string,
  id: string,
  content: string,
  revision: number,
  domain: Domain = "life",
  canCommit?: () => boolean | Promise<boolean>,
  options: { signal?: AbortSignal; budgetMs?: number; throwOnError?: boolean } = {}
): AsyncGenerator<string, boolean> {
  const prompt = renderPrompt(await loadPromptTemplate(store, "review-followup"), { content });
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(new Error("AI 建议生成超时")), options.budgetMs ?? 10 * 60_000);
  const aborted = Promise.withResolvers<null>();
  const onAbort = () => aborted.resolve(null);
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();
  let raw = "";
  const iterator = getGateway().chat(`review-followup:${draftId(domain, id)}`, prompt, domain, signal, {
    streamMode: "structured", cancelOnAbort: true,
  })[Symbol.asyncIterator]();
  try {
    for (;;) {
      const step = await Promise.race([iterator.next(), aborted.promise]);
      if (step === null || signal.aborted) {
        if (options.throwOnError) throw signal.reason ?? new Error("AI 建议已停止");
        return false;
      }
      if (step.done) break;
      raw += step.value;
      yield step.value;
    }
    raw = raw.trim().replace(/^```(?:markdown|md|json)?\s*\n([\s\S]*?)\n```$/i, "$1").trim();
    const suggestion = formatReviewSuggestion(raw, content);
    if (signal.aborted || suggestion === null || canCommit && !(await canCommit()) || signal.aborted) return false;
    return setReviewSuggestion(appDb, draftId(domain, id), revision, content.trim(), raw);
  } catch (error) {
    if (options.throwOnError) throw error;
    return false;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
    // Cancellation must not block an already durable confirmation if a provider
    // ignores abort. A late response has no path to the commit above.
    void iterator.return?.().catch(() => {});
  }
}

/** Manual confirmation needs neither a generated draft nor a working AI backend. */
export async function confirmReview(
  store: VaultStore,
  appDb: string,
  id: string,
  content: string,
  domain: Domain = "life"
): Promise<{ suggestion: string }> {
  const revision = await persistConfirmedReview(store, appDb, id, content, domain);
  let raw = "";
  const gen = streamReviewSuggestion(store, appDb, id, content, revision, domain, undefined, { budgetMs: 5_000 });
  for (;;) {
    const step = await gen.next();
    if (step.done) {
      const suggestion = formatReviewSuggestion(raw.trim(), content);
      return { suggestion: step.value && suggestion !== null ? suggestion : "" };
    }
    raw += step.value;
  }
}

/** 三态:复盘文件非空=已完成;有草稿=待确认;否则未开始。 */
export async function reviewStatus(
  store: VaultStore,
  appDb: string,
  id: string,
  domain: Domain = "life"
): Promise<ReviewStatus> {
  if ((await readConfirmed(store, id, domain)) !== "") return "confirmed";
  const draft = getDraft(appDb, draftId(domain, id));
  if (draft !== null && draft.status === "draft") return "draft";
  return "none";
}

/** History walks the year/month hierarchy, newest IDs first (read-only). */
export async function reviewHistory(
  store: VaultStore,
  domain: Domain = "life"
): Promise<Array<{ id: string; kind: ReviewKind; excerpt: string }>> {
  const ids: string[] = [];
  async function visit(rel: string, depth: number): Promise<void> {
    for (const name of await store.listDir(rel)) {
      const child = `${rel}/${name}`;
      if ((depth === 0 && /^\d{4}$/.test(name)) || (depth === 1 && /^\d{2}$/.test(name))) {
        await visit(child, depth + 1);
      } else if (name.endsWith(".md")) {
        const id = name.slice(0, -3);
        if (reviewKindOf(id) !== null && relForReviewId(id, domain) === child) ids.push(id);
      }
    }
  }
  await visit(reviewsRoot(domain), 0);
  const sorted = ids.map(id => ({ id, date: reviewWeekDates(id).at(-1) ?? id }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const out: Array<{ id: string; kind: ReviewKind; excerpt: string }> = [];
  for (const { id } of sorted) {
    const text = await readConfirmed(store, id, domain);
    if (text !== "") {
      out.push({
        id,
        kind: reviewKindOf(id)!,
        excerpt: text.replace(/\s+/g, " ").slice(0, 60),
      });
    }
  }
  return out;
}

/**
 * 懒 cron(spec §4.6「周日 21:30 可配 / 每月 1 号」):
 * 到点且尚无初稿/复盘时自动生成。周复盘默认可配:
 * REVIEW_WEEKLY_DOW(0=周日) + REVIEW_WEEKLY_TIME(HH:mm);月复盘每月 1 号。
 */
export function reviewDue(id: string, now: Date = new Date()): boolean {
  const kind = reviewKindOf(id);
  if (kind === "week") {
    if (id !== reviewWeekId(dayjs(now).format("YYYY-MM-DD"))) return false;
    const dow = Number(process.env.REVIEW_WEEKLY_DOW ?? 0);
    const time = process.env.REVIEW_WEEKLY_TIME ?? "21:30";
    // 周一起始的一周里,dow 落在本周内的那天(周日=本周最后一天)
    const target = reviewDates(id).find((d) => dayjs(d).day() === dow);
    if (target === undefined) return false;
    const trigger = dayjs(`${target}T${time}:00`);
    const n = dayjs(now);
    return n.isAfter(trigger) || n.isSame(trigger);
  }
  if (kind === "month") {
    // 上月复盘:进入本月 1 号即到期
    const prev = dayjs(now).startOf("month").subtract(1, "month").format("YYYY-MM");
    return id === prev;
  }
  return false;
}
