import {z} from "zod";
import {roles,stages,supportKinds} from "./schema";
import {writingCoverageLedgerSchema,writingCoverageBlockIssues,type WritingCoverageLedger,type WritingCoverageBlockIssue} from "./writing-coverage-schema";

/**
 * Timeline direct-writing wire protocol. It is deliberately distinct from the
 * free-chat tool contract: one strict JSON object per line, type first. Only
 * block.text is shown while parsing; evidence, gaps, check reasons and framing
 * never become preview content. Structural validity is not factual review.
 */
const blockRecord=z.object({
 type:z.literal("block"),section:z.string().max(160).default(""),text:z.string().min(1).max(6000),
 kind:z.enum(["contribution",...supportKinds,"recognition"]),role:z.enum(roles).optional(),stage:z.enum(stages).optional(),
 citations:z.array(z.object({id:z.string().min(1).max(30),quote:z.string().min(2).max(3000)}).strict()).min(1).max(10),
}).strict();
const gapRecord=z.object({type:z.literal("gap"),section:z.string().max(160),text:z.string().min(1).max(500)}).strict();
const check=z.object({index:z.number().int().nonnegative(),passed:z.boolean(),reason:z.string().min(1).max(1000)}).strict();
// Cardinality is checked against completed body records at finish(), not at the wire layer.
const endRecord=z.object({type:z.literal("end"),checks:z.array(check).max(40),coverage:writingCoverageLedgerSchema.optional()}).strict();
const recordSchema=z.discriminatedUnion("type",[blockRecord,gapRecord,endRecord]);
export type WritingStreamBlock=Omit<z.infer<typeof blockRecord>,"type">;
export type WritingStreamGap=Omit<z.infer<typeof gapRecord>,"type">;
export type WritingStreamCheck=z.infer<typeof check>;
export type WritingStreamSnapshot={content:string;blocks:WritingStreamBlock[];gaps:WritingStreamGap[];complete:boolean};
export type WritingStreamResult={blocks:WritingStreamBlock[];gaps:WritingStreamGap[];checks:WritingStreamCheck[];coverage?:WritingCoverageLedger;complete:true};

type ObjectFrame={kind:"object";state:"keyOrEnd"|"key"|"colon"|"value"|"commaOrEnd";keys:Set<string>;key?:string};
type ArrayFrame={kind:"array";state:"valueOrEnd"|"value"|"commaOrEnd"};
type Frame=ObjectFrame|ArrayFrame;
type RecordKind="block"|"gap"|"end";
type ActiveString={target:"key"|"value";value:string;escape:boolean;unicode:string|null;high:string;rootKey?:string;preview:boolean};
const encoder=new TextEncoder();
const ws=(c:string)=>c===" "||c==="\t"||c==="\r";
const primitive=/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/;
const hex=/^[0-9a-f]$/i;
function wireError(){return new Error("模型输出不符合写作流协议");}
function limitError(){return new Error("模型输出超过写作流安全预算");}
/** Safe feedback for a structurally sound terminal record with invalid semantic
 * check coverage. Never includes body text, evidence, or model check reasons. */
export class WritingCheckCoverageError extends Error {
 readonly expected:number[];
 readonly received:number[];
 constructor(expected:number[],received:number[]){
  super("语义自检索引必须逐项对应正文块，不包含待补材料");
  this.name="WritingCheckCoverageError";
  this.expected=[...expected];
  this.received=[...received];
 }
}
/** Coverage points outside the actual body. Only safe goal/index metadata. */
export class WritingGoalCoverageError extends Error {
 readonly issues:WritingCoverageBlockIssue[];
 constructor(issues:WritingCoverageBlockIssue[]){
  super("工作目标覆盖引用的正文索引超出实际正文范围");
  this.name="WritingGoalCoverageError";
  this.issues=issues.map(x=>({...x,blockIndices:[...x.blockIndices]}));
 }
}

/**
 * Linear incremental lexer. JSON.parse is used once per finished record, not
 * once per token. The lexer tracks object/array grammar and duplicate keys so
 * a nested text key or delayed escape can never be mistaken for visible prose.
 * The retained raw buffer is bounded and contains only the current record.
 */
export class WritingStreamParser {
 private readonly maxBytes:number;
 private readonly maxRecordBytes:number;
 private readonly maxBlocks:number;
 private readonly maxDepth:number;
 private bytes=0;
 private recordBytes=0;
 private line="";
 private stack:Frame[]=[];
 private rootDone=false;
 private str:ActiveString|null=null;
 private atom:string|null=null;
 private recordKind:RecordKind|undefined;
 private section="";
 private preview="";
 private failed=false;
 private terminal=false;
 private sealed=false;
 private blocks:WritingStreamBlock[]=[];
 private gaps:WritingStreamGap[]=[];
 private checks:WritingStreamCheck[]=[];
 private coverage:WritingCoverageLedger|undefined;
 constructor(options:{maxBytes?:number;maxRecordBytes?:number;maxBlocks?:number;maxDepth?:number}={}){
  this.maxBytes=options.maxBytes??1_500_000;
  this.maxRecordBytes=options.maxRecordBytes??120_000;
  this.maxBlocks=Math.min(40,options.maxBlocks??40);
  this.maxDepth=options.maxDepth??16;
  if(this.maxBytes<=0||this.maxRecordBytes<=0||this.maxBlocks<=0||this.maxDepth<2)throw limitError();
 }

 snapshot():WritingStreamSnapshot {
  const result:{section:string;text:string}[]=[...this.blocks];
  if(!this.failed&&this.recordKind==="block"&&this.preview)result.push({section:this.section,text:this.preview});
  let heading="";
  const content=result.map(b=>{
   const prefix=b.section&&b.section!==heading?"## "+b.section+"\n\n":"";
   heading=b.section;
   return prefix+b.text;
  }).join("\n\n");
  return {content,blocks:[...this.blocks],gaps:[...this.gaps],complete:this.sealed&&!this.failed};
 }
 /** Server-only structured evidence for objective repair diagnostics. Unlike
  * snapshot(), this is never a visible preview or SSE payload. */
 draftForValidation(){return {blocks:[...this.blocks],gaps:[...this.gaps],...(this.coverage!==undefined?{coverage:[...this.coverage]}:{})};}
 /** Accept arbitrary ordinary text deltas; never pass private reasoning here. */
 push(chunk:string):WritingStreamSnapshot {
  if(this.failed||this.sealed)throw wireError();
  try{
   this.bytes+=encoder.encode(chunk).length;
   if(this.bytes>this.maxBytes)throw limitError();
   // Iterate UTF-16 units for lexical correctness even if transport splits a surrogate pair.
   for(let i=0;i<chunk.length;i++){
    const c=chunk[i];
    if(c==="\n"){if(this.str)throw wireError();this.endLine();continue}
    if(this.terminal){if(!ws(c))throw wireError();continue}
    // UTF-8 byte upper bound for input units, conservatively treating split
    // surrogate halves independently. Never undercounts the retained record.
    const code=c.charCodeAt(0);
    this.recordBytes+=code<0x80?1:code<0x800?2:3;
    if(this.recordBytes>this.maxRecordBytes)throw limitError();
    this.line+=c;this.feed(c);
   }
   return this.snapshot();
  }catch(error){this.fail();throw error;}
 }
 finish():WritingStreamResult {
  if(this.failed)throw wireError();
  if(!this.sealed){
   try{
    this.endLine();
    if(!this.terminal||!this.blocks.length)throw wireError();
    const expected=this.blocks.map((_,i)=>i),received=this.checks.map(c=>c.index);
    if(received.length!==expected.length||new Set(received).size!==expected.length||received.some(i=>i>=expected.length)){
     throw new WritingCheckCoverageError(expected,received);
    }
    if(this.coverage){
     const issues=writingCoverageBlockIssues(this.coverage,this.blocks.length);
     if(issues.length)throw new WritingGoalCoverageError(issues);
    }
    this.sealed=true;
   }catch(error){this.fail();throw error;}
  }
  return {blocks:[...this.blocks],gaps:[...this.gaps],checks:[...this.checks],...(this.coverage!==undefined?{coverage:[...this.coverage]}:{}),complete:true};
 }
 private fail(){this.failed=true;this.line="";this.stack=[];this.atom=null;this.str=null;this.preview=""}
 private resetLine(){
  this.line="";this.recordBytes=0;this.stack=[];this.rootDone=false;this.str=null;this.atom=null;this.recordKind=undefined;this.section="";this.preview="";
 }
 private endLine(){
  if(!this.line.trim()){this.resetLine();return}
  if(this.terminal||this.str||this.atom!==null||!this.rootDone||this.stack.length)throw wireError();
  let raw:unknown;try{raw=JSON.parse(this.line)}catch{throw wireError()}
  const parsed=recordSchema.safeParse(raw);if(!parsed.success)throw wireError();
  const r=parsed.data;
  if(r.type==="block"){
   if(this.blocks.length>=this.maxBlocks)throw limitError();
   const {type:_,...b}=r;this.blocks.push(b);
  }else if(r.type==="gap"){
   if(this.gaps.length>=20)throw limitError();
   const {type:_,...g}=r;this.gaps.push(g);
  }else{
   // The complete stream must be syntactically valid; defer semantic check
   // coverage to finish so a repair can target just the typed index mismatch.
   this.checks=r.checks;this.coverage=r.coverage;this.terminal=true;
  }
  this.resetLine();
 }
 private top(){return this.stack[this.stack.length-1]}
 private newFrame(kind:"object"|"array"){
  if(this.stack.length>=this.maxDepth)throw limitError();
  this.stack.push(kind==="object"?{kind,state:"keyOrEnd",keys:new Set()}:{kind,state:"valueOrEnd"});
 }
 private closeFrame(){
  this.stack.pop();
  if(!this.stack.length)this.rootDone=true;
 }
 private valueStart(c:string,f:Frame){
  const rootKey=this.stack.length===1&&f.kind==="object"?f.key:undefined;
  // These fields are strings by protocol, never nested payloads.
  if(rootKey&&["type","section","text"].includes(rootKey)&&c!=='"')throw wireError();
  f.state="commaOrEnd";
  if(c==='"'){
   this.str={target:"value",value:"",escape:false,unicode:null,high:"",rootKey,preview:rootKey==="text"&&this.recordKind==="block"};
  }else if(c==="{"||c==="["){this.newFrame(c==="{"?"object":"array");}
  else if(/[tfn0-9-]/.test(c)){this.atom=c}
  else throw wireError();
 }
 private feed(c:string){
  if(this.str){this.feedString(c);return}
  if(this.atom!==null){
   if(/[a-z0-9eE+.-]/.test(c)){this.atom+=c;return}
   if(!primitive.test(this.atom))throw wireError();
   this.atom=null; // delimiter must still be processed
  }
  if(ws(c))return;
  const f=this.top();
  if(!f){
   if(this.rootDone||c!=="{")throw wireError();
   this.newFrame("object");return;
  }
  if(f.kind==="object"){
   if(f.state==="keyOrEnd"||f.state==="key"){
    if(c==="}"&&f.state==="keyOrEnd"){this.closeFrame();return}
    if(c!=='"')throw wireError();
    this.str={target:"key",value:"",escape:false,unicode:null,high:"",preview:false};return;
   }
   if(f.state==="colon"){if(c!==":")throw wireError();f.state="value";return}
   if(f.state==="value"){this.valueStart(c,f);return}
   if(c==="}"){this.closeFrame();return}
   if(c!==",")throw wireError();f.state="key";return;
  }
  if(f.state==="valueOrEnd"||f.state==="value"){
   if(c==="]"&&f.state==="valueOrEnd"){this.closeFrame();return}
   this.valueStart(c,f);return;
  }
  if(c==="]"){this.closeFrame();return}
  if(c!==",")throw wireError();f.state="value";
 }
 private appendUnit(s:ActiveString,c:string){
  const code=c.charCodeAt(0);
  if(s.high){
   if(code<0xdc00||code>0xdfff)throw wireError();
   c=s.high+c;s.high="";
  }else{
   if(code>=0xd800&&code<=0xdbff){s.high=c;return}
   if(code>=0xdc00&&code<=0xdfff)throw wireError();
  }
  if(s.preview&&(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(c)))throw wireError();
  s.value+=c;
  if(s.preview){
   this.preview+=c;
   if(this.preview.length>6000)throw limitError();
  }
 }
 private feedString(c:string){
  const s=this.str!;
  if(s.unicode!==null){
   if(!hex.test(c))throw wireError();
   s.unicode+=c;
   if(s.unicode.length===4){this.appendUnit(s,String.fromCharCode(parseInt(s.unicode,16)));s.unicode=null}
   return;
  }
  if(s.escape){
   s.escape=false;
   if(c==="u"){s.unicode="";return}
   const escapes:Record<string,string>={'"':'"',"\\":"\\","/":"/",b:"\b",f:"\f",n:"\n",r:"\r",t:"\t"};
   if(!Object.hasOwn(escapes,c))throw wireError();
   this.appendUnit(s,escapes[c]);return;
  }
  if(c==="\\"){s.escape=true;return}
  if(c==='"'){
   if(s.high)throw wireError();
   this.str=null;
   if(s.target==="key"){
    const f=this.top();if(f?.kind!=="object"||f.keys.has(s.value))throw wireError();
    // Require type first so ordinary preview never starts before identifying the record.
    if(this.stack.length===1&&f.keys.size===0&&s.value!=="type")throw wireError();
    f.keys.add(s.value);f.key=s.value;f.state="colon";
   }else if(s.rootKey==="type"){
    if(!["block","gap","end"].includes(s.value))throw wireError();
    this.recordKind=s.value as RecordKind;
   }else if(s.rootKey==="section"&&this.recordKind==="block"){
    if(s.value.length>160||/[\u0000-\u001f]/.test(s.value))throw wireError();
    this.section=s.value;
   }
   return;
  }
  if(c.charCodeAt(0)<32)throw wireError();
  this.appendUnit(s,c);
 }
}
