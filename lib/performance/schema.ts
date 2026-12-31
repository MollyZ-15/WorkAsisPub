import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max);
const date = z.iso.date();
export const periodSchema = z.object({ from: date, to: date }).strict().refine(p =>
  p.from <= p.to && Date.parse(p.to) - Date.parse(p.from) <= 366 * 86_400_000,
  "请选择不超过一年的有效日期范围");
export const roles = ["待确认", "主导", "负责", "协作", "参与", "他人"] as const;
export const stages = ["待确认", "计划", "探索验证", "已交付", "已应用"] as const;
export const modes = ["performance", "award"] as const;
export const evidenceSchema = z.object({
  id: text(128), kind: z.enum(["achievement", "task", "review", "manual", "history", "project"]),
  date, label: text(500), ref: text(1000), text: text(12000), goal:z.object({key:text(1000),title:text(500)}).strict().optional(),
  archive:z.object({type:z.enum(modes),period:periodSchema,basis:z.enum(["report-period","dated-entry","award-date","contribution-period"]),attribution:z.enum(["self-report","individual-award","explicit-self","team","unknown"]),fact:z.enum(["reported","plan","honor"]),personalAction:z.boolean().optional(),goalScope:z.enum(["explicit-link","corroboration-required"]).optional(),headings:z.array(z.string().max(500)).max(5).optional(),section:z.string().max(500),awardDate:date.optional()}).strict().optional(),
}).strict();
export type Evidence = z.infer<typeof evidenceSchema>;
export const manualSchema = z.object({ date, label: text(500), text: text(12000) }).strict();
export const anchorSchema = z.object({
  id: text(128), project: text(200), role: z.enum(roles), stage: z.enum(stages),
  challenge: optionalText(2000), action: text(2000), result: optionalText(2000),
  impact: optionalText(2000), metrics: z.array(text(300)).max(12),
  evidence: z.array(z.object({ sourceId: text(128), quote: text(3000) }).strict()).min(1).max(10),
  gaps: z.array(text(300)).max(10),
}).strict();
export type Anchor = z.infer<typeof anchorSchema>;
export const supportKinds=["help_given","help_received","improvement","plan","request"] as const;
export const supportFactSchema=z.object({
  id:text(128),kind:z.enum(supportKinds),statement:text(1600),
  evidence:z.array(z.object({sourceId:text(128),quote:text(1000)}).strict()).min(1).max(3),
}).strict();
export type SupportFact=z.infer<typeof supportFactSchema>;
export const ledgerSchema = z.object({
  version: z.literal(1), period: periodSchema,
  sources: z.array(evidenceSchema).min(1).max(100),
  anchors: z.array(anchorSchema).min(1).max(60),
}).strict();
export type Ledger = z.infer<typeof ledgerSchema>;
export type Period = z.infer<typeof periodSchema>;
export type WritingMode = typeof modes[number];
export const blockSchema = z.object({ anchorId: text(128), text: text(6000) }).strict();
export const draftSchema = z.object({ blocks: z.array(blockSchema).min(1).max(5) }).strict();
export type Draft = z.infer<typeof draftSchema>;
export const automaticBlockSchema = z.object({
  anchorId: text(128).optional(), anchorIds:z.array(text(128)).max(10).optional(),
  section:optionalText(160).optional(), text:text(6000),
}).strict().refine(b=>(b.anchorId!==undefined)!==(b.anchorIds!==undefined),"请提供贡献引用");
export const automaticDraftSchema = z.object({blocks:z.array(automaticBlockSchema).min(1).max(24)}).strict();
export type AutomaticDraft=z.infer<typeof automaticDraftSchema>;
export const goalSelectionSchema = z.array(text(1000)).max(200).refine(a=>new Set(a).size===a.length,"目标重复");
export const autoSchema = z.object({ action: z.literal("auto"), period: periodSchema, goals: goalSelectionSchema, mode:z.enum(modes), limit:z.number().int().min(40).max(6000), requirements:optionalText(3000), styleRefs:z.array(text(1000)).max(500).refine(a=>new Set(a).size===a.length,"历史参考重复"), history:z.boolean().default(true), resumeJob:z.string().uuid().optional(),rewrite:z.boolean().optional() }).strict();
export const requestSchema = z.discriminatedUnion("action", [
  autoSchema,
  z.object({action:z.literal("savePrompt"),mode:z.enum(modes),etag:text(128),content:text(24000)}).strict(),
  z.object({ action:z.literal("saveDocument"), period:periodSchema, mode:z.enum(modes), title:optionalText(160), content:text(60000), generated:z.boolean(), jobId:z.string().uuid().optional(), manuallyEdited:z.boolean().optional() }).strict(),
  z.object({ action:z.literal("updateDocument"), rel:text(1000), etag:text(128), content:text(200000) }).strict(),
  z.object({ action: z.literal("extract"), period: periodSchema, ids: z.array(text(128)).max(30), manual: z.array(manualSchema).max(10) }).strict(),
  z.object({ action: z.literal("generate"), ledger: ledgerSchema, anchorIds: z.array(text(128)).min(1).max(5),
    mode: z.enum(modes), limit: z.number().int().min(40).max(6000), requirements: optionalText(3000), styleRefs: z.array(text(1000)).max(3), styleText: optionalText(6000) }).strict(),
  z.object({ action: z.literal("saveLedger"), ledger: ledgerSchema }).strict(),
  z.object({ action: z.literal("saveDraft"), ledger: ledgerSchema, mode: z.enum(modes), content: text(6000) }).strict(),
]);
