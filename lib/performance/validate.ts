import { ledgerSchema, draftSchema, automaticDraftSchema, type Anchor, type SupportFact, type Draft, type Ledger } from "./schema";

/** Links are exact evidence excerpts, never guessed citations or similarity matches. */
export function validateLedger(input: unknown): Ledger {
  const ledger = ledgerSchema.parse(input);
  const sources = new Map(ledger.sources.map(s => [s.id, s]));
  if (sources.size !== ledger.sources.length || new Set(ledger.anchors.map(a => a.id)).size !== ledger.anchors.length)
    throw new Error("证据或贡献 ID 重复");
  for (const source of sources.values()) {
    if (source.date < ledger.period.from || source.date > ledger.period.to) throw new Error("来源不在本期范围内");
  }
  for (const anchor of ledger.anchors) {
    for (const e of anchor.evidence) {
      const s = sources.get(e.sourceId);
      if (!s || !s.text.includes(e.quote)) throw new Error("贡献引用缺失或不是来源原文：" + anchor.project);
    }
  }
  return ledger;
}
export function selectedAnchors(ledger: Ledger, ids: string[]): Anchor[] {
  if (!ids.length || ids.length > 5 || ids.length !== new Set(ids).size) throw new Error("请选择 1–5 项不重复的核心贡献");
  return ids.map(id => {
    const a = ledger.anchors.find(a => a.id === id);
    if (!a || a.role === "待确认" || a.role === "他人" || a.stage === "待确认" || a.stage === "计划")
      throw new Error("请选择已确认本人角色且已有实际进展的贡献");
    return a;
  });
}
// Literal arithmetic guard. Units are linguistic tokens, not project/industry keywords.
// The separate reviewer covers paraphrased Chinese numerals, metric scope and semantic entailment.
const AMOUNT = /(?:[<>≤≥≈~]|约)?[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[+＋多余])?\s*(?:%|％|‰|毫秒|微秒|纳秒|秒|分钟|小时|天|周|个月|年|人月|人天|人周|万元|亿元|元|万行|亿行|万|亿|倍|项|条|个|次|人|份|套|行|GB|MB|KB|TB|ms|s|B)(?![a-zA-Z])(?:左右)?|(?:[<>≤≥≈~]|约)?[+-]?\d+(?:\.\d+)?(?:[+＋多余])?/gu;
export function numericLiterals(text: string): string[] {
  return [...text.normalize("NFKC").matchAll(AMOUNT)].map(m => m[0].replace(/[,\s]/g, ""));
}
export function validateDraft(raw: unknown, anchors: Anchor[], limit: number): Draft {
  const draft = draftSchema.parse(raw);
  if (draft.blocks.length !== anchors.length || draft.blocks.some((b, i) => b.anchorId !== anchors[i].id))
    throw new Error("草稿必须逐项关联所选贡献，顺序一致且不得重复或遗漏");
  for (const [i, block] of draft.blocks.entries()) {
    const anchor = anchors[i];
    // Only confirmed fields of the SAME contribution, not globally pooled evidence/history.
    const allowed = new Set(numericLiterals([anchor.project, anchor.challenge, anchor.action, anchor.result, anchor.impact, ...anchor.metrics].join("\n")));
    for (const n of numericLiterals(block.text))
      if (!allowed.has(n)) throw new Error(`「${anchor.project}」存在未经该项证据确认的数字或单位：${n}`);
  }
  if ([...draft.blocks.map(b => b.text).join("\n").replace(/\s/g, "")].length > limit)
    throw new Error(`草稿超出 ${limit} 字，请提高字数或减少贡献项后重试`);
  return draft;
}

/** Automatic writing follows the current user template's sections rather than forcing one paragraph per contribution.
 * Every factual block carries explicit anchor provenance. Gap-only sections are permitted, never treated as facts. */
export function validateAutomaticDraft(raw:unknown,anchors:Anchor[],limit:number,support:SupportFact[]=[]) {
  const draft=automaticDraftSchema.parse(raw);
  const used=new Set<string>();
  for(const block of draft.blocks) {
    const ids=block.anchorIds ?? [block.anchorId!];
    if(new Set(ids).size!==ids.length || ids.some(id=>!anchors.some(a=>a.id===id)&&!support.some(a=>a.id===id))) throw new Error("草稿存在未知或重复的贡献引用");
    if(!ids.length && !/^\s*\[待补[：:][^\]\r\n]+\]\s*$/.test(block.text)) throw new Error("无证据章节只能明确标注待补");
    for(const id of ids) used.add(id);
    const allowed=new Set(ids.flatMap(id=>{const a=anchors.find(a=>a.id===id);return numericLiterals(a?[a.project,a.challenge,a.action,a.result,a.impact,...a.metrics].join("\n"):support.find(s=>s.id===id)!.statement);}));
    const structural=(block.section??"").replace(/^\s*\d+[.、)]\s*/,"")+"\n"+block.text.replace(/^\s*\d+[.、)]\s*/gm,"");
    for(const n of numericLiterals(structural))if(!allowed.has(n))throw new Error("草稿存在未经引用贡献证据确认的数字或单位："+n);
  }
  if(!used.size)throw new Error("没有可核验事实进入草稿");
  if(anchors.some(a=>!used.has(a.id)))throw new Error("草稿不能静默遗漏已选核心贡献");
  const content=renderAutomaticDraft(draft);
  if([...content.replace(/\s/g,"")].length>limit)throw new Error(`草稿超出 ${limit} 字，请提高字数或减少贡献项后重试`);
  return draft;
}
export function renderAutomaticDraft(draft:import("./schema").AutomaticDraft) {
  let previous="";
  return draft.blocks.filter(b=>b.anchorId!==undefined||!!b.anchorIds?.length).map(b=>{const section=b.section??"";const heading=section&&section!==previous?"## "+section+"\n\n":"";previous=section;return heading+b.text;}).join("\n\n");
}
