import type {Evidence} from "./schema";
export const CONTEXT_BUDGET=28_000;
export type PackedEvidence=Evidence&{shortId:string};
type FactRow=[string,string,string,string,Evidence["archive"]?];
type FactGroup={goal:{key:string;title:string}|null;rows:FactRow[]};
export type FactPage={groups:FactGroup[];ids:string[];chars:number};
const size=(x:unknown)=>JSON.stringify(x).length;
export function packEvidence(sources:Evidence[],budget=CONTEXT_BUDGET){
 const uniq=[...new Map(sources.map(s=>[s.id,s])).values()];
 const rows:PackedEvidence[]=uniq.map((s,i)=>({...s,shortId:"E"+(i+1)}));
 const grouped=new Map<string,PackedEvidence[]>();
 for(const row of rows){const key=row.goal?.key??"";const list=grouped.get(key)??[];list.push(row);grouped.set(key,list);}
 const pages:FactPage[]=[];let groups:FactGroup[]=[],ids:string[]=[];
 function flush(){if(ids.length){pages.push({groups,ids,chars:size({groups,ids})});groups=[];ids=[];}}
 for(const items of grouped.values()){
  items.sort((a,b)=>a.date.localeCompare(b.date)||a.shortId.localeCompare(b.shortId,undefined,{numeric:true}));
  for(const row of items){const tuple:FactRow=row.archive?[row.shortId,row.date,row.kind,row.text,row.archive]:[row.shortId,row.date,row.kind,row.text];
   const add=()=>{const last=groups.at(-1);if(last&&last.goal?.key===row.goal?.key)last.rows.push(tuple);else groups.push({goal:row.goal??null,rows:[tuple]});ids.push(row.shortId);};
   add();
   if(size({groups,ids})>budget){groups.at(-1)!.rows.pop();if(!groups.at(-1)!.rows.length)groups.pop();ids.pop();flush();add();if(size({groups,ids})>budget)throw new Error("单条事实超过安全上下文预算");}
  }
 }
 flush();return {sources:rows,pages};
}
