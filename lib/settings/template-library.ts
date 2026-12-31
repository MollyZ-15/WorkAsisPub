import type { Domain } from "@/lib/mode";
import { DEFAULT_PROMPTS, type PromptName } from "@/lib/agent/prompts-defaults";
import { promptRel } from "@/lib/agent/prompts";
import { DIARY_TEMPLATE_REL, DIARY_TEMPLATE_SEED, validateDiaryTemplate } from "@/lib/diary/template";
import { defaultReviewTemplate, templateRel, type ReviewKind } from "@/lib/review/template";
import { readSeedText, seedTextIfMissing } from "@/lib/vault/seed-files";

export type TemplateCategory = "system" | "journal" | "manual";
export interface TemplateDefinition {
  id: string; label: string; description: string; category: TemplateCategory; rel: string; defaultText: string;
}
const labels: Record<PromptName, [string, string]> = {
  encouragement: ["今日鼓励", "主页今日鼓励的语气、事实范围和长度"],
  "achievement-extract": ["成就提取", "从明确已发生的记录中提取成就候选"],
  "library-complete": ["书籍元数据", "按书名补充可靠的书籍信息"],
  "chat-opener": ["聊天开场", "对近日记录的简短回应模板（在支持时使用）"],
  "review-generate": ["复盘润色", "依据当期证据逐节生成复盘"],
  "review-followup": ["复盘建议", "根据已确认复盘提出少量建议"],
  "wiki-ingest": ["知识整理", "按主题归纳原始资料并保留来源"],
  "wiki-lint": ["知识巡检", "识别矛盾、过时结论与来源不足"],
  "work-performance-review": ["绩效自评生成", "工作时光轴绩效 AI 生成的结构、篇幅和事实要求"],
  "work-award-writing": ["报奖词生成", "工作时光轴报奖词 AI 生成的结构、篇幅和事实要求"],
  "travel-extract": ["旅行提取", "只提取实际发生的本人旅行"],
};
const reviewLabel: Record<ReviewKind, string> = {week: "周", month: "月", year: "年"};
const manual: TemplateDefinition[] = [
  {
    id: "manual-performance", label: "绩效自评写作", category: "manual", rel: "workasis/prompts/performance-self-review.md",
    description: "复制到获准的助手，手工提供本期证据；不会自动读取本地绩效目录。",
    defaultText: `请根据我明确提供或授权访问的材料，整理一份中文绩效自评草稿。先确认考核期间、职责与评价口径。

分别区分本期事实、本人贡献、协作团队贡献、尚待确认的指标和往年事实。按目标/职责梳理成果、关键技术或业务难点、行动与可核验结果；量化数据必须来自本期证据，标注出处，不补造数字。历史绩效（本机 Work/绩效/）只能作为事实脉络和写作风格参考，不得充作本期成果。获奖材料（Work/各种获奖/）仅在我明确授权时使用。

用第一人称，简洁、具体、客观。返回可编辑草稿和待补证据清单，不自动修改原始资料，不上传材料。不具备本地文件访问能力时，请我提供必要摘录；不要假称看过资料。
`,
  },
  {
    id: "manual-award", label: "报奖材料润色", category: "manual", rel: "workasis/prompts/award-writing.md",
    description: "复制使用：从授权资料中提炼成果、难点、创新及量化价值。",
    defaultText: `请仅根据我明确提供的获奖或提名材料，梳理面向评审的成果描述。先确认奖项要求、篇幅、时期及贡献归属。

突出具体挑战、本人负责的关键工作、创新机制及已验证价值；从证据中提炼可复核指标，区分推断、合作成果和已实现结果。若有不足，列待验证项，不编造奖项、客户、数据或贡献。可参考我授权提供的历史绩效或获奖材料的措辞，但不把往年事实写成本次事实。

输出一份结构化草稿，再提供一版符合指定字数的简稿，保留必要数字与引用。只展示文本，不自动读写本地目录，不向外部服务上传资料。
`,
  },
];
export const TEMPLATE_LIBRARY: readonly TemplateDefinition[] = [
  ...Object.entries(DEFAULT_PROMPTS).map(([id, defaultText]) => {
    const key = id as PromptName;
    return { id: `system-${id}`, category: "system" as const, label: labels[key][0], description: labels[key][1], rel: promptRel(key), defaultText };
  }),
  { id: "journal-diary", category: "journal", label: "生活日记", description: "每日日记标题与手写区；须使用三级及以下标题。", rel: DIARY_TEMPLATE_REL, defaultText: DIARY_TEMPLATE_SEED },
  ...(["life", "work"] as const).flatMap((domain: Domain) => (["week", "month", "year"] as const).map((kind: ReviewKind) => ({
    id: `journal-${domain}-${kind}`, category: "journal" as const,
    label: `${domain === "work" ? "工作" : "生活"}${reviewLabel[kind]}复盘`,
    description: "定义复盘章节与 AI/手写占位符，修改仅影响下一次生成。",
    rel: templateRel(kind, domain), defaultText: defaultReviewTemplate(kind, domain),
  }))),
  ...manual,
];
export function lookupTemplate(id: unknown): TemplateDefinition | undefined {
  return TEMPLATE_LIBRARY.find(item => item.id === id);
}
export function validateTemplateText(item: TemplateDefinition, content: unknown): asserts content is string {
  if (typeof content !== "string" || !content.trim() || content.length > 65_536) throw new Error("内容不能为空且最长 65536 字符");
  if (item.id === "journal-diary") validateDiaryTemplate(content);
}
export type WritingPromptName = "work-performance-review" | "work-award-writing";
const legacyWritingPrompts: Record<WritingPromptName, TemplateDefinition> = {
  "work-performance-review": manual[0],
  "work-award-writing": manual[1],
};

/** On upgrade, make existing custom writing instructions effective without
 * replacing either the old manual file or an already-present canonical file.
 * An untouched old default is intentionally not used as an AI-generation prompt.
 */
export async function initializeWritingPrompt(root: string, name: WritingPromptName) {
  const rel = promptRel(name);
  if (await readSeedText(root, rel) !== null) return;
  const legacy = legacyWritingPrompts[name];
  const previous = await readSeedText(root, legacy.rel);
  const normalize = (text: string) => text.replace(/\r\n/g, "\n").trim();
  const customized = previous !== null && !!previous.trim() && normalize(previous) !== normalize(legacy.defaultText);
  await seedTextIfMissing(root, rel, customized ? previous : DEFAULT_PROMPTS[name]);
}

export async function initializeTemplateLibrary(root: string) {
  // No AI/API/network: initialize the fixed catalogue even when AI is off.
  for (const item of TEMPLATE_LIBRARY) {
    if (item.id === "system-work-performance-review") await initializeWritingPrompt(root, "work-performance-review");
    else if (item.id === "system-work-award-writing") await initializeWritingPrompt(root, "work-award-writing");
    else await seedTextIfMissing(root, item.rel, item.defaultText);
  }
}
