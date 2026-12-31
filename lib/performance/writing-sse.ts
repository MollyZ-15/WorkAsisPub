import {readSseJson} from "@/lib/agent/stream-events";
/** Timeline compatibility adapter: old response fields remain accepted during upgrade,
 * but all incremental framing is shared with the other AI consumers. */
export type WritingPreview={content:string;verified:false;stage?:string};
export type WritingStreamEvent<T,P>={type?:string;status?:string;text?:string;verified?:false;stage?:string;result?:T;progress?:P;preview?:WritingPreview;error?:string};
export async function readWritingSse<T,P>(stream:ReadableStream<Uint8Array>,callbacks:{onProgress?:(p:P)=>void;onPreview?:(p:WritingPreview)=>void}={},signal?:AbortSignal):Promise<T>{
 return readSseJson<T>(stream,value=>{
  const e=value as WritingStreamEvent<T,P>;
  if(typeof e.error==="string"&&e.error)throw Error(e.error);
  if(e.progress)callbacks.onProgress?.(e.progress);
  const preview=e.type==="text_replace"&&e.verified===false&&typeof e.text==="string"?{content:e.text,verified:false as const,stage:e.stage}:e.preview;
  if(preview&&preview.verified===false&&typeof preview.content==="string")callbacks.onPreview?.(preview);
  if(e.result!==undefined&&e.result!==null)return {done:true,value:e.result};
  if(e.type==="terminal")throw Error("AI 流未返回已核验草稿");
  return {done:false};
 },signal);
}
