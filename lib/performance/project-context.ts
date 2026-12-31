import { createHash } from "node:crypto";
import type { VaultStore } from "@/lib/vault/store";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { assertScopedPath } from "./scope";
import { evidenceSchema, type Evidence, type Period } from "./schema";

type GoalChoice={key:string;rel:string;title:string;category:string};
type Reference={ref:string;text:string};
const allowed=(rel:string)=>/^Work\/(?:raw|wiki)\/(?:[^/]+\/)*[^/]+\.md$/i.test(rel) && !rel.split("/").some(s=>s.startsWith(".")||s==="assets"||/[\\\x00-\x1f]/.test(s)) && !["Work/wiki/log.md","Work/wiki/index.md"].includes(rel);
const directLinks=(text:string)=>[...text.matchAll(/\[\[((?:Work\/)?(?:raw|wiki)\/[^\]\n#|]+)(?:#[^\]\n|]+)?(?:\|[^\]\n]+)?\]\]/g)].map(m=>{
  const rel=m[1].startsWith("Work/")?m[1]:`Work/${m[1]}`;return rel.endsWith(".md")?rel:rel+".md";
}).filter(allowed);
const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
function currentLines(text:string,period:Period) {
  return text.split(/\r?\n/).flatMap(line=>{
    const m=/^\s*(?:[-*]\s+)?(\d{4}-\d{2}-\d{2})[：:\s]+\S/.exec(line);
    return m&&m[1]>=period.from&&m[1]<=period.to&&Number.isFinite(Date.parse(m[1]))&&new Date(m[1]).toISOString().slice(0,10)===m[1]&&line.length<=12000?[{date:m[1],line}]:[];
  });
}
/** Read only goal documents and explicitly linked Work Markdown. Wiki is background, never a new factual source;
 * dated original raw entries can enter the same independent evidence checks. Log ingestion date is not fact date. */
export async function projectContext(store:VaultStore,period:Period,goals:GoalChoice[],selectedKeys:string[],sources:Evidence[],full=false) {
  const refs:Reference[]=[],evidence:Evidence[]=[],warnings:string[]=[];
  const actual=new Set(sources.flatMap(s=>s.goal?[s.goal.key]:[]));
  const candidates=goals.filter(g=>selectedKeys.length?selectedKeys.includes(g.key):actual.has(g.key));
  const goalsForPeriod=candidates.filter(g=>{const y=g.rel.match(/\/(\d{4})\//)?.[1];return y!==undefined&&y>=period.from.slice(0,4)&&y<=period.to.slice(0,4)});
  const links=new Map<string,GoalChoice>(); const permitted=new Set<string>(); const ambiguous=new Set<string>();
  const bind=(rel:string,g:GoalChoice)=>{const prior=links.get(rel);if(prior && prior.key!==g.key)ambiguous.add(rel);else links.set(rel,g);};
  for(const g of goalsForPeriod) {
    try{
      await assertScopedPath(store,g.rel);const raw=await store.readTextIfExists(g.rel);if(!raw)continue;
      const {body}=parseFrontmatter(raw);refs.push({ref:g.rel,text:`工作目标（不是已完成事实）：${g.title}\n`+(full?body:body.slice(0,2000))});
      for(const link of directLinks(raw)){bind(link,g);permitted.add(link);}
    }catch{warnings.push("一份关联工作目标无法读取");}
  }
  for(const source of sources)if(source.goal){const g=goalsForPeriod.find(g=>g.key===source.goal?.key);if(g)for(const link of directLinks(source.text)){bind(link,g);permitted.add(link);}}
  // Explore only explicit direct links from an already-scoped wiki page. No basename guesses or unbounded directory crawls.
  const seen=new Set<string>();
  while(links.size&&seen.size<(full?200:20)){
    const next=[...links].find(([rel])=>!seen.has(rel));if(!next)break;
    const [rel,g]=next;seen.add(rel);
    try{
      await assertScopedPath(store,rel);const raw=await store.readTextIfExists(rel);if(!raw)continue;
      const {data,body}=parseFrontmatter(raw);if(data.parse_error)continue;
      if(rel.startsWith("Work/wiki/"))for(const link of directLinks(raw).filter(l=>l.startsWith("Work/raw/")))bind(link,g);
      refs.push({ref:rel,text:`关联目标：${g.title}（仅背景；采集日期不是成果日期）\n`+(full?body:body.slice(0,2000))});
      if(rel.startsWith("Work/raw/"))for(const {date,line} of currentLines(body,period)){
        const s=evidenceSchema.safeParse({id:digest(rel+"\n"+line),kind:"project",date,label:g.title,ref:rel,text:line,goal:{key:g.key,title:g.title}});
        if(s.success)evidence.push(s.data);
      }
    }catch{warnings.push("一份明确关联的项目资料无法安全读取");}
  }
  if(ambiguous.size)warnings.push("有明确关联多个工作目标的共享资料，仅作背景，未自动归属其事实。");
  if(links.size>seen.size)warnings.push(`有 ${links.size-seen.size} 份关联项目资料超过本次读取上限，未计入草稿。`);
  // Bounded, date-relevant wiki log: use only entries naming an already-linked path, and never as fact evidence.
  if(permitted.size){
    try{await assertScopedPath(store,"Work/wiki/log.md");const log=await store.readTextIfExists("Work/wiki/log.md");
      const matching=(full?(log??""):(log??"").slice(-80000)).split(/(?=^## \[\d{4}-\d{2}-\d{2}\])/m).filter(block=>{
        const m=/^## \[(\d{4}-\d{2}-\d{2})\]/.exec(block);return m&&m[1]>=period.from&&m[1]<=period.to&&[...permitted].some(rel=>block.includes(rel));
      });
      if(matching.length)refs.push({ref:"Work/wiki/log.md",text:"知识库摄入记录（仅为背景，不代表完成日期）：\n"+(full?matching.join("\n"):matching.slice(-3).join("\n").slice(0,2000))});
    }catch{warnings.push("关联知识库日志无法读取");}
  }
  // Context only; precise fact candidates from every accepted dated raw entry are still batch-processed.
  if(!full&&refs.length>6)warnings.push("背景参考按明确关联优先保留 6 份；不影响已验证原文事实的分批整理。");
  return {refs:full?refs.filter(r=>!ambiguous.has(r.ref)):refs.filter(r=>!ambiguous.has(r.ref)).slice(0,6),evidence:[...new Map(evidence.filter(s=>!ambiguous.has(s.ref)).map(s=>[s.id,s])).values()],warnings};
}
