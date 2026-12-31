import type {NativeTurnProgress} from "./dsh-native";
/** Public, model-independent wire contract. Structured consumers must not send
 * raw JSON/model output as ordinary text. Activity is metadata, never reasoning. */
export type StreamActivity=NativeTurnProgress;
export type StreamTerminal<T=unknown>={type:"terminal";status:"success"|"error"|"cancelled";result?:T;error?:string};
export type StreamEvent<T=unknown,P=unknown>=
 |{type:"activity";activity:StreamActivity}
 |{type:"text_delta";text:string}
 |{type:"text_replace";text:string;verified?:false;stage?:string}
 |{type:"progress";progress:P}
 |StreamTerminal<T>;
export const encodeStreamEvent=(event:StreamEvent)=>"data: "+JSON.stringify(event)+"\n\n";
type Decision<T>={done:true;value:T}|{done:false};

/** Shared incremental SSE framing; JSON payloads are only decoded at complete
 * event boundaries. Handles arbitrary UTF-8 chunks, CRLF, multi-line data and
 * comments. A closed/truncated stream is never interpreted as success. */
export async function readSseJson<T>(stream:ReadableStream<Uint8Array>,onEvent:(value:unknown)=>Decision<T>,signal?:AbortSignal):Promise<T>{
 const reader=stream.getReader(),decoder=new TextDecoder();
 let buffer="",data:string[]=[];
 const abort=()=>{void reader.cancel().catch(()=>{})};
 signal?.addEventListener("abort",abort,{once:true});
 try{
  signal?.throwIfAborted();
  for(;;){
   const {value,done}=await reader.read();signal?.throwIfAborted();
   buffer+=value?decoder.decode(value,{stream:!done}):done?decoder.decode():"";
   if(buffer.length>4_000_000)throw Error("AI 流事件超过安全预算");
   for(;;){
    const i=buffer.search(/[\r\n]/);
    if(i<0||(!done&&i===buffer.length-1&&buffer[i]==="\r"))break;
    const line=buffer.slice(0,i),sep=buffer[i]==="\r"&&buffer[i+1]==="\n"?2:1;buffer=buffer.slice(i+sep);
    if(!line){if(data.length){const result=onEvent(JSON.parse(data.join("\n")));data=[];if(result.done)return result.value;}continue}
    if(line.startsWith(":"))continue;
    const colon=line.indexOf(":"),field=colon<0?line:line.slice(0,colon);let val=colon<0?"":line.slice(colon+1);if(val.startsWith(" "))val=val.slice(1);
    if(field==="data"){data.push(val);if(data.reduce((n,s)=>n+s.length,0)>4_000_000)throw Error("AI 流事件超过安全预算");}
   }
   if(done)break;
  }
  throw Error("AI 连接中断，原有草稿仍保留，请重试");
 }finally{signal?.removeEventListener("abort",abort);try{await reader.cancel()}catch{/* preserve real error */}}
}
function validEvent(value:unknown):value is StreamEvent{
 if(value===null||typeof value!=="object")return false;const e=value as StreamEvent;
 if(e.type==="text_delta"||e.type==="text_replace")return typeof e.text==="string";
 if(e.type==="activity")return !!e.activity&&typeof e.activity.phase==="string";
 if(e.type==="progress")return "progress" in e;
 if(e.type==="terminal")return ["success","error","cancelled"].includes(e.status);
 return false;
}
export async function readStreamEvents<T=unknown,P=unknown>(response:Response,callback:(event:StreamEvent<T,P>)=>void,signal?:AbortSignal):Promise<StreamTerminal<T>>{
 if(!response.ok||!response.body||!response.headers.get("content-type")?.includes("text/event-stream"))throw Error("AI 流连接不可用");
 return readSseJson<StreamTerminal<T>>(response.body,v=>{
  if(!validEvent(v))throw Error("AI 流事件格式不合法");const event=v as StreamEvent<T,P>;
  callback(event);return event.type==="terminal"?{done:true,value:event}:{done:false};
 },signal);
}
