import type {Evidence,Period,WritingMode} from "./schema";
import {naturalChunks} from "./writing-chunks";

type Basis="report-period"|"dated-entry"|"award-date"|"contribution-period";
type Attribution="self-report"|"individual-award"|"explicit-self"|"team"|"unknown";
type FactKind="reported"|"plan"|"honor";
export type ArchiveDocument={rel:string;title:string;mode:WritingMode};
type ArchiveDraft=Omit<Evidence,"id">;
const year=(n:number)=>String(n).padStart(4,"0");
const month=(n:number)=>String(n).padStart(2,"0");
const last=(y:number,m:number)=>new Date(Date.UTC(y,m,0)).getUTCDate();
const months=(y:number,start:number,end:number):Period=>({from:`${year(y)}-${month(start)}-01`,to:`${year(y)}-${month(end)}-${last(y,end)}`});
const valid=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const date=(text:string):string|undefined=>{
 const m=/(^|[^\d])((?:19|20)\d{2})[年./-](\d{1,2})[月./-](\d{1,2})(?:日|\b)/.exec(text);
 if(!m)return undefined;const x=`${m[2]}-${month(Number(m[3]))}-${month(Number(m[4]))}`;
 return valid(x)?x:undefined;
};
const within=(p:Period,scope:Period)=>p.from>=scope.from&&p.to<=scope.to;
const fullDateRange=(s:string):Period|undefined=>{
 const p=[...s.matchAll(/(?:19|20)\d{2}[年./-]\d{1,2}[月./-]\d{1,2}(?:日)?/g)].map(m=>date(m[0])).filter((x):x is string=>!!x);
 const between=/[~～至到—–]|\s-\s/.test(s);
 return p.length===2&&between&&p[0]<=p[1]?{from:p[0],to:p[1]}:undefined;
};
/** Interpret explicit report/award coverage, not arbitrary years mentioned in prose. */
export function archivePeriod(text:string,hint?:number):Period|undefined{
 const range=fullDateRange(text);if(range)return range;
 const ymatch=/(?:19|20)\d{2}/.exec(text);const y=ymatch?Number(ymatch[0]):hint;
 if(!y||!Number.isInteger(y))return undefined;
 if(/(?:上半年|半年度|年中|中期|H1\b|first half)/i.test(text))return months(y,1,6);
 if(/(?:下半年|H2\b|second half)/i.test(text))return months(y,7,12);
 const q=/(?:第\s*)?([一二三四1234])\s*季度|(?:Q\s*([1-4]))\b/i.exec(text);
 if(q){const i="一二三四".includes(q[1]??"__")?"一二三四".indexOf(q[1])+1:Number(q[1]??q[2]);return months(y,(i-1)*3+1,i*3);}
 const m=/(?:19|20)\d{2}\s*(?:年\s*|[-./])\s*(\d{1,2})\s*月(?!\s*\d+日)/.exec(text);
 if(m&&Number(m[1])>=1&&Number(m[1])<=12)return months(y,Number(m[1]),Number(m[1]));
 if(/(?:年度|全年|年终|年底|年末|annual|year.end|full.year)/i.test(text)||/^(?:19|20)\d{2}\s*年?\s*(?:绩效|自评|总结|复盘|审视|考核|评估|performance|review)\s*$/i.test(text))return months(y,1,12);
 if(/^(?:19|20)\d{2}年?$/.test(text.trim()))return months(y,1,12);
 return undefined;
}
const exactDate=(s:string):Period|undefined=>{const d=date(s);return d?{from:d,to:d}:undefined};
const metadataPeriod=(data:Record<string,unknown>):Period|undefined=>{
 const from=data.contributionFrom??data.periodFrom??data.from, to=data.contributionTo??data.periodTo??data.to;
 if(typeof from==="string"&&typeof to==="string"&&valid(from)&&valid(to)&&from<=to)return {from,to};
 for(const v of [data.contributionPeriod,data.period,data.reviewPeriod,data.awardPeriod])if(typeof v==="string"){const p=archivePeriod(v);if(p)return p;}
};
const normalized=(s:string)=>s.normalize("NFKC").replace(/\s+/g,"").trim();
const isPlan=(s:string)=>/^(?:(?:[-*+]\s*|\d+[.、)]\s*|[一二三四五六七八九十]+[、.]\s*))*\s*(?:并|同时|此外)?\s*(?:下一步|后续(?:计划|安排|拟|将|须|需要|希望|推进|开展)|未来(?:计划|拟|将|考虑)|待办(?:事项|计划)?(?:[：:]|$)|待(?:完成|验证|确认|推进)|拟开展|规划(?:[：:]|$)|计划(?:[：:]|将|于|在|完|提|开|推|建|实|进|扩|补|支|验|解|做|尝|继)|希望(?:共同|后续|未来|能|继续)|将(?:于|在|进一步|继续|开展|完成|推进|实现)|next steps?|future plans?)/i.test(s.trim())&&!/^(?:计划已完成|按计划完成|已完成.*计划|计划达成)/.test(s.trim());
const planHeading=(s:string)=>/^(?:下一步|后续|未来|待办|待完成|规划|计划|目标与行动|next steps?|future plans?)/i.test(s.trim());
// Separate explicit future clauses at natural sentence boundaries, never discard preceding accomplished facts.
function factParts(text:string,defaultKind:FactKind):{text:string;fact:FactKind}[]{
 const parts=(text.match(/[^。！？；;\n]+[。！？；;]?|\n/g)??[]).flatMap(part=>part.split(/(?<=[，,])(?=\s*(?:并|同时|此外)?\s*(?:希望(?:共同|后续|未来|能|继续)|下一步|后续(?:计划|拟|将|需要|希望)|计划(?:将|于|在|完|提|开|推)|将(?:于|在|进一步|继续)))/i));
 const groups:{text:string;fact:FactKind}[]=[];
 for(const part of parts){
  if(!part.trim()){if(groups.length)groups.at(-1)!.text+=part;continue}
  const f=defaultKind==="plan"||isPlan(part)?"plan":defaultKind;
  const last=groups.at(-1);if(last&&last.fact===f)last.text+=part;else groups.push({text:part,fact:f});
 }
 return groups;
}
const isCurrent=(s:string)=>/(?:当前进展|实际进展|工作进展|已完成|本期成果|阶段成果|贡献|交付|总结|progress|achievements?|results?)/i.test(s);
const self=(s:string)=>/(?:^|[\s，。；：:、（(])(?:我|本人|个人)(?:负责|主导|牵头|参与|协作|支撑|完成|承担|推动|提出|实现|构建|开发|交付|贡献|设计|组织|推进|开展|解决|优化)/m.test(s);
const collective=(s:string)=>/(?:团队|集体|全组|小组|项目组|共同|联合|team)/i.test(s);
const placeholder=(s:string)=>/(?:\b[xX]{2,}\b|\b[Tt][Bb][Dd]\b|\b[Tt][Bb][Cc]\b|待补(?:充)?|待确认|未填写|\?{2,})/.test(s);
function add(out:ArchiveDraft[],doc:ArchiveDocument,text:string,period:Period,basis:Basis,attribution:Attribution,fact:FactKind,section:string,awardDate?:string,personalAction?:boolean,sourceHeadings:string[]=[]){
 const body=text.trim();if(!body)return;
 if(placeholder(body)){for(const part of body.match(/[^。；;，,\n]+[。；;，,]?/g)??[])if(!placeholder(part)&&part.trim())add(out,doc,part,period,basis,attribution,fact,section,awardDate,personalAction,sourceHeadings);return;}
 for(const chunk of naturalChunks(body,10000)){
  const payload={kind:"history" as const,date:period.to,label:(doc.title+(section?" · "+section:"")).slice(0,500),ref:doc.rel,text:chunk.trim(),
   archive:{type:doc.mode,period,basis,attribution,fact,section:section.slice(0,500),...(sourceHeadings.length?{headings:sourceHeadings.slice(-5).map(h=>h.slice(0,500))}:{}),...(awardDate?{awardDate}:{}),...(personalAction?{personalAction}:{})}};
  if(payload.text)out.push(payload);
 }
}
// Record boundaries are Markdown headings / standalone emphasized headings; fields are list or plain label:value rows.
const headings=(line:string)=>{
 const m=/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)??/^\s*\*\*([^*：:\n]+)\*\*\s*$/.exec(line)??/^\s*【([^】]+)】\s*$/.exec(line);
 return m?.[1]?.trim();
};
const fields=(lines:string[])=>{
 const rows=new Map<string,string>();let key:string|undefined;
 for(const line of lines){
  const m=/^\s*(?:[-*+]\s+)?(?:\*\*([^*\n：:]+)\*\*|([^：:\n]{1,36}))[：:]\s*(.*)$/.exec(line);
  if(m){key=(m[1]??m[2]).trim();rows.set(key,m[3]);}
  else if(key&&line.trim())rows.set(key,rows.get(key)+"\n"+line);
 }
 return rows;
};
const field=(f:Map<string,string>,pattern:RegExp)=>[...f].find(([k])=>pattern.test(k))?.[1]??"";
const awardDateKey=/(?:获奖|授奖|表彰|颁奖|奖励|award)(?:时间|日期|date|time)/i;
const contributionPeriodKey=/(?:贡献|事迹|项目|成果|评选|评奖|考核|评价|所属|工作)(?:发生)?(?:周期|期间|时段|年度|时间范围|时间|日期)|^(?:周期|期间|时间范围|period)$/i;
const narrativeKey=/(?:获奖|表彰|奖励|主要|个人|团队)?(?:事迹|成果|贡献|理由|简介|成效|achievement|contribution|citation)/i;
const memberKey=/^(?:获奖|奖励|表彰|团队|项目)?(?:成员|人员|获奖人|得主|recipient|members?|winners?)$/i;
function awardEvidence(doc:ArchiveDocument,body:string,data:Record<string,unknown>,scope:Period,out:ArchiveDraft[]){
 const records:{title:string;lines:string[];header?:string}[]=[];let record:{title:string;lines:string[];header?:string}={title:doc.title,lines:[]};
 for(const line of body.split(/\r?\n/)){const h=headings(line);if(h){if(record.lines.some(l=>l.trim()))records.push(record);record={title:h,lines:[],header:line.trim()};}else record.lines.push(line);}
 if(record.lines.some(l=>l.trim()))records.push(record);
 for(const r of records){
  const f=fields(r.lines),awardField=field(f,awardDateKey);
  const awardDate=date(awardField)|| (typeof data.awardDate==="string"&&valid(data.awardDate)?data.awardDate:undefined);
  const declared=field(f,contributionPeriodKey);
  const parenthetical=awardField.match(/[（(]([^）)]+)[）)]/)?.[1]??"";
  // Explicit contribution window takes precedence. Date of ceremony never overrides an older contribution window.
  const stated=declared||parenthetical;
  // A declared award/contribution period may use an administrative qualifier ("immediate", special award, etc.).
  // One explicit year with no numeric subperiod remains a year envelope, never the ceremony date.
  const coarseYear=/^\s*((?:19|20)\d{2})\s*年?\s*[^\d()（）]{0,16}\s*$/.exec(stated);
  const contribution=stated?(archivePeriod(stated,awardDate?Number(awardDate.slice(0,4)):undefined)??exactDate(stated)??(coarseYear&&!placeholder(stated)?months(Number(coarseYear[1]),1,12):undefined)):metadataPeriod(data);
  const members=field(f,memberKey),category=field(f,/^(?:(?:奖项|获奖|奖励|表彰)(?:分类|类别|类型|性质)|分类|类别|类型|award type|category)$/i),context=r.title+"\n"+members+"\n"+category;
  const individual=/(?:个人奖|个人荣誉|individual award|personal award)/i.test(context)||/^(?:个人|individual|personal)$/i.test(category.trim())||/^(?:本人|我)(?:（[^）]*）)?\s*$/.test(members.trim());
  const team=collective(context)||/[,，、;；\n]/.test(members);
  const memberSelf=/(?:^|[，、；;\s])(?:本人|我)(?:$|[，、；;\s（(])/.test(members);
  const awardAttr:Attribution=individual&&!team?"individual-award":team?"team":"unknown";
  if(awardDate&&within({from:awardDate,to:awardDate},scope)&&(individual||team||memberSelf)){
   // Ceremony recorded this period, even when the recognized work belongs to an older period.
   // Exact field values only: the past achievement narrative is intentionally absent.
   add(out,doc,awardField||awardDate,{from:awardDate,to:awardDate},"award-date",awardAttr,"honor",r.title,awardDate,memberSelf,r.header?[r.header]:[]);
  }
  if(stated&&!contribution)continue;
  const coverage=contribution??(awardDate?{from:awardDate,to:awardDate}:undefined);
  if(!coverage||!within(coverage,scope))continue;
  let any=false;
  for(const [k,value] of f)if(narrativeKey.test(k)&&!awardDateKey.test(k)&&!contributionPeriodKey.test(k)&&!memberKey.test(k)){
   any=true;const personal=self(value)||/^(?:个人|本人)贡献/.test(k);const attribution:Attribution=individual&&!team?"individual-award":team?"team":personal?"explicit-self":"unknown";
   // Keep narrative paragraphs exact; schedule/future-plan rows may not substantiate achieved contributions.
   for(const part of factParts(value,"reported"))add(out,doc,part.text,coverage,contribution?"contribution-period":"award-date",attribution,part.fact,r.title+" · "+k,awardDate,personal&&self(part.text),r.header?[r.header]:[]);
  }
  // Unstructured award entries without identifiable narrative are context only; do not treat lists of names or dates as achievements.
  if(!any)continue;
 }
}
function reportEvidence(doc:ArchiveDocument,body:string,data:Record<string,unknown>,scope:Period,out:ArchiveDraft[]){
 const declared=metadataPeriod(data)??archivePeriod(doc.title);
 // A declared report period is an envelope, not an exact event date. For a narrower query, only explicitly dated lines qualify.
 let section="",state:FactKind="reported",buffer:string[]=[];
 let parentSection="",parentHeading="",statusHeading="";
 const flush=()=>{
  const t=buffer.join("\n").trim();buffer=[];
  if(!t)return;
  const lead=/^\s*(?:[-*]\s+)?((?:19|20)\d{2}-\d{2}-\d{2})[：:\s]+\S/.exec(t);
  const exact=lead&&valid(lead[1])?{from:lead[1],to:lead[1]}:undefined;
  const coverage=exact??declared;if(!coverage||!within(coverage,scope))return;
  if(declared&&exact&&!within(exact,declared))return;
  const fact:FactKind=state==="plan"?"plan":"reported";
  for(const part of factParts(t,fact)){
   const personal=self(part.text);const attr:Attribution=collective(part.text)?"team":personal?"explicit-self":"self-report";
   add(out,doc,part.text,coverage,exact?"dated-entry":"report-period",attr,part.fact,section,undefined,personal,[parentHeading,statusHeading].filter(Boolean));
  }
 };
 for(const line of body.replace(/([^\n])(?=【[^】]+】)/g,"$1\n").split(/\r?\n/)){
  // Inline status headings: 【当前进展】… / 【下一步规划】….
  const inline=/^\s*【([^】]+)】\s*(.*)$/.exec(line);
  const emphasized=/^\s*(?:[-*]\s+)?\*\*([^*]+)\*\*[：:]\s*(.*)$/.exec(line);
  const status=inline??(emphasized&&(isPlan(emphasized[1])||isCurrent(emphasized[1]))?emphasized:null);
  const plain=/^\s*(?:[一二三四五六七八九十]+[、.]|\d+[.、)]|[-*])\s*(.{1,35})\s*$/.exec(line);
  const plainStatus=plain&&/^(?:(?:当前|本期|阶段|实际|主要)?(?:工作进展|进展|成果|贡献|总结|复盘)|(?:下一步|后续|未来)(?:工作)?(?:规划|计划|安排)|待办|next steps?|progress)[：:]?$/i.test(plain[1])?plain[1]:undefined;
  const chineseTop=/^\s*[一二三四五六七八九十]+[、.]\s*([^。；;，,]{1,45})\s*$/.exec(line)?.[1]?.trim();
  const h=status?.[1]??headings(line)??plainStatus??chineseTop;
  if(h){flush();const isStatus=!!status||!!plainStatus||planHeading(h)||/^(?:当前|本期|阶段|实际|主要)?(?:工作进展|进展|成果|贡献|总结|复盘)$/i.test(h.trim());
   if(isStatus&&!chineseTop){statusHeading=status?line.slice(0,line.length-(status[2]?.length??0)).trim():line.trim();section=[parentSection,h].filter(Boolean).join(" · ");}
   else{parentSection=h;parentHeading=line.trim();statusHeading="";section=h;}
   state=planHeading(h)?"plan":"reported";if(status?.[2]?.trim())buffer.push(status[2]);continue;}
  if(!line.trim()){flush();continue;}
  if(/^\s*(?:[-*]\s+)?(?:19|20)\d{2}-\d{2}-\d{2}[：:\s]+\S/.test(line)){flush();buffer.push(line);flush();continue;}
  // Separate list items, retaining context from the current heading. Never use a whole mixed plan/result block.
  if(/^\s*(?:[-*+]\s+|\d+[.、)]\s*)/.test(line)&&buffer.length)flush();
  buffer.push(line);
 }
 flush();
}
/** Return formal current-period evidence only; generated AI drafts remain background, never training on self-generated claims. */
export function archiveEvidenceDrafts(doc:ArchiveDocument,body:string,scope:Period,data:Record<string,unknown>={},validMeta=true):{evidence:ArchiveDraft[];isDraft:boolean;body:string}{
 const isDraft=doc.rel.split("/").includes("AI草稿")||data.draft===true||/^#.*（草稿，待本人定稿）/.test(body);
 const out:ArchiveDraft[]=[];
 if(validMeta&&!isDraft&&data.generated!==true&&(data.workasisWriting!==true||data.generated===false)){
  if(doc.mode==="award")awardEvidence(doc,body,data,scope,out);
  else reportEvidence(doc,body,data,scope,out);
 }
 return {evidence:out,isDraft,body};
}
export function sameArchiveClaim(a:string,b:string){return normalized(a)===normalized(b)}

export const archiveIdentity=(s:ArchiveDraft)=>s.ref+"\n"+JSON.stringify(s.archive)+"\n"+s.text;

/** Scope by stable goal ID, never filename/title similarity. Unlinked archives remain
 * candidates only when actual directly linked work exists; submission must cite a
 * directly linked source and verify same-project semantics for each candidate claim. */
export function scopeArchiveSources(archive:Evidence[],keys:string[],goals:{key:string;rel:string;title:string}[],direct:Evidence[]):Evidence[]{
 if(!keys.length)return archive;
 const linked=goals.filter(g=>keys.includes(g.key));
 const hasDirect=direct.some(s=>s.goal&&keys.includes(s.goal.key));
 return archive.flatMap<Evidence>(source=>{
  const src=source.archive;if(!src)return [];
  const explicit=linked.filter(g=>{
   const path=g.rel.replace(/\.md$/,""), original=[source.text,...(src.headings??[])].join("\n"), refs=[...original.matchAll(/\[\[([^\]#|\n]+)(?:#[^\]\n|]+)?(?:\|[^\]\n]+)?\]\]/g)].map(m=>m[1].replace(/\.md$/,""));
   return refs.includes(path)||(original.match(/(?:taskbook_goal_id|goalId)\s*[：:]\s*([^\s,，;；]+)/)?.[1]===g.key);
  });
  if(explicit.length===1)return [{...source,goal:{key:explicit[0].key,title:explicit[0].title},archive:{...src,goalScope:"explicit-link" as const}}];
  if(hasDirect)return [{...source,archive:{...src,goalScope:"corroboration-required" as const}}];
  return [];
 });
}
