import { createHash, randomUUID } from "node:crypto";
import { parseFrontmatter, serializeFrontmatter } from "@/lib/vault/frontmatter";
import type { VaultStore } from "@/lib/vault/store";
import type { Period, WritingMode, Evidence } from "./schema";
import { assertScopedPath, portablePathSegment } from "./scope";
import { archiveEvidence } from "./archive-evidence";

export const WRITING_ROOTS = { performance: "Work/绩效", award: "Work/各种获奖" } as const;
export type WritingDocument = { rel: string; mode: WritingMode; title: string; folder: string; excerpt: string };
export function documentMode(rel: string): WritingMode | null {
  if (!/\.(md|txt)$/i.test(rel) || rel.split("/").some(p => !portablePathSegment(p) || p.startsWith(".") || p === "assets")) return null;
  for (const mode of ["performance", "award"] as const) if (rel.startsWith(WRITING_ROOTS[mode] + "/")) return mode;
  return null;
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
async function rawDocument(store: VaultStore, rel: string) {
  if (!documentMode(rel)) throw new Error("不是绩效或获奖文档");
  await assertScopedPath(store, rel);
  const raw = await store.readTextIfExists(rel);
  if (raw === null) throw new Error("文档不存在，请刷新存档");
  return raw;
}
export async function listWritingDocuments(store: VaultStore) {
  const docs: WritingDocument[] = [];
  const warnings: string[] = [];
  for (const mode of ["performance", "award"] as const) {
    const root = WRITING_ROOTS[mode];
    await assertScopedPath(store, root);
    for (const rel of await store.listFiles(root)) {
      if (documentMode(rel) !== mode) continue;
      const name = rel.slice(root.length + 1);
      // Excerpts are intentionally not loaded while listing; history bodies remain local until opened or explicitly used for writing.
      docs.push({ rel, mode, title: name.split("/").at(-1)!.replace(/\.(md|txt)$/i,""), folder: name.split("/").slice(0,-1).join("/"), excerpt: "" });
    }
  }
  return { documents: docs.sort((a,b) => b.rel.localeCompare(a.rel)), warnings };
}
export async function readWritingDocument(store: VaultStore, rel: string) {
  const raw = await rawDocument(store, rel);
  let content = raw, prefix = "";
  try { const p = parseFrontmatter(raw); content = p.body; prefix = raw.slice(0,raw.length - p.body.length); } catch { /* Corrupt metadata stays visible and editable. */ }
  return { rel, content, etag: hash(raw), title: rel.split("/").at(-1)!.replace(/\.(md|txt)$/i, ""), mode: documentMode(rel)!, metadata: !!prefix };
}
export async function updateWritingDocument(store: VaultStore, rel: string, etag: string, content: string) {
  const current = await rawDocument(store, rel);
  if (hash(current) !== etag) throw new Error("原文已在其他地方修改，请重新打开再编辑");
  let prefix = "";
  try { prefix = current.slice(0,current.length - parseFrontmatter(current).body.length); } catch { /* Keep malformed source as editor content. */ }
  await store.updateTextAsync(rel, async (raw, exists) => {
    await assertScopedPath(store, rel);
    if (!exists || raw !== current) throw new Error("原文已变化，请重新打开");
    return prefix + content;
  }, { expectedText: current, checked: true, backup: true });
  return readWritingDocument(store, rel);
}
export async function createWritingDocument(store: VaultStore, mode: WritingMode, period: Period, content: string, title: string, generated: boolean) {
  const root = WRITING_ROOTS[mode];
  await assertScopedPath(store, root);
  const name = title.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "").replace(/^\.+/, "").trim().slice(0,80) || (mode === "performance" ? "绩效自评" : "报奖词");
  const rel = await store.writeTextUnique(`${root}/${period.to}-${name}-${randomUUID().slice(0,8)}.md`, serializeFrontmatter({ workasisWriting: true, generated, from: period.from, to: period.to }, content));
  return readWritingDocument(store, rel);
}
/** Generic retrieval tokens: Unicode words and CJK bigrams, used only to find context, never to bind a goal or authorize a fact. */
function tokens(s: string) {
  const words = s.toLowerCase().match(/[a-z0-9]{2,}|[\p{Script=Han}]+/gu) ?? [];
  return new Set(words.flatMap(w => /[\p{Script=Han}]/u.test(w) ? [...w].slice(1).map((_,i) => [...w].slice(i,i+2).join("")) : [w]));
}
export async function relatedWritingHistory(store: VaultStore, period: Period, query: string, explicit: string[] = [], scoped = false, full = false, includeContext = true) {
  const { documents } = await listWritingDocuments(store);
  const selected = new Set(explicit);
  if (selected.size !== explicit.length || explicit.some(r => !documents.some(d=>d.rel===r))) throw new Error("历史参考文档已变化");
  const q = tokens(query), rows: {ref:string;text:string;score:number;mode:WritingMode;explicit:boolean}[] = [], evidence: Evidence[] = [], warnings: string[] = [];
  for (const d of documents) {
    try {
      const raw = await rawDocument(store, d.rel);
      const parsed=archiveEvidence(d,raw,period);
      const {body,isDraft}=parsed;
      // A selected goal must not silently acquire archive facts through title similarity.
      if(!scoped)evidence.push(...parsed.evidence);
      if (!includeContext || (isDraft && !selected.has(d.rel))) continue;
      const t=tokens(d.title+"\n"+body); let score=0; for(const k of q) if(t.has(k)) score++;
      rows.push({ref:d.rel,text:full?body:body.slice(0,6000),score,mode:d.mode,explicit:selected.has(d.rel)});
    } catch { if(full&&selected.has(d.rel))throw new Error(`明确选择的历史文档无法读取：${d.title}`);warnings.push(`一份历史文档无法读取：${d.title}`); }
  }
  // Top two from each existing folder plus explicitly chosen references; bound each request. Context is not completeness coverage.
  const sorted=rows.sort((a,b)=>Number(b.explicit)-Number(a.explicit)||b.score-a.score||b.ref.localeCompare(a.ref));
  const matching=sorted.filter(r=>r.explicit||r.score>0);
  const relevant=full?(matching.length?matching:(["performance","award"] as const).flatMap(m=>sorted.filter(r=>r.mode===m).slice(0,1))):null;
  const refs=relevant?relevant.map(({ref,text})=>({ref,text})):[...new Map([...sorted.filter(r=>r.explicit),...(["performance","award"] as const).flatMap(m=>sorted.filter(r=>r.mode===m).slice(0,2))].map(r=>[r.ref,r])).values()].slice(0,7).map(({ref,text})=>({ref,text}));
  return { refs, evidence: [...new Map(evidence.map(e=>[e.id,e])).values()], warnings };
}
