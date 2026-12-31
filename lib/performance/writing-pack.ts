import {createHash} from "node:crypto";
import {CONTEXT_BUDGET} from "./writing-fact-pack";
export {packEvidence,CONTEXT_BUDGET} from "./writing-fact-pack";
export type {PackedEvidence,FactPage} from "./writing-fact-pack";
import {naturalChunks} from "./writing-chunks";
export {naturalChunks} from "./writing-chunks";
export type ContextRef={ref:string;text:string;explicit?:boolean;kind:"history"|"project"};
export type ContextChunk={id:string;ref:string;kind:"history"|"project";explicit:boolean;text:string;digest:string;part:number;parts:number};
export type ContextPage={rows:ContextChunk[];chars:number};
const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
const size=(x:unknown)=>JSON.stringify(x).length;
export function packContext(refs:ContextRef[],budget=CONTEXT_BUDGET){
 const chunks:ContextChunk[]=[];
 for(const ref of refs){const parts=naturalChunks(ref.text,Math.max(1000,Math.floor(budget/3)));const hash=digest(ref.text);
  parts.forEach((text,i)=>chunks.push({id:"X"+(chunks.length+1),ref:ref.ref,kind:ref.kind,explicit:!!ref.explicit,text,digest:hash,part:i+1,parts:parts.length}));
 }
 const pages:ContextPage[]=[];let rows:ContextChunk[]=[];
 for(const chunk of chunks){if(rows.length&&size([...rows,chunk])>budget){pages.push({rows,chars:size(rows)});rows=[];}if(size([chunk])>budget)throw new Error("背景片段超过安全预算");rows.push(chunk);}
 if(rows.length)pages.push({rows,chars:size(rows)});
 return {chunks,pages};
}
