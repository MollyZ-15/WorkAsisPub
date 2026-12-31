import {it,expect} from "vitest";
import {encodeStreamEvent,readStreamEvents,type StreamEvent} from "@/lib/agent/stream-events";
it("common SSE decodes split UTF-8 and CRLF, metadata and text independently, then exact terminal",async()=>{
 const events:StreamEvent[]=[{type:"activity",activity:{phase:"running",event:"reasoning-delta",elapsedMs:12,observedTextChars:0,observedReasoningEvents:1,observedToolEvents:0}},{type:"text_delta",text:"正文🙂"},{type:"text_replace",text:"已经校验的正文"},{type:"progress",progress:{processed:1}},{type:"terminal",status:"success",result:{ok:true}}];
 const bytes=new TextEncoder().encode(": keep-alive\r\n\r\n"+events.map(e=>encodeStreamEvent(e).replaceAll("\n","\r\n")).join(""));
 const stream=new ReadableStream<Uint8Array>({start(c){for(const b of bytes)c.enqueue(new Uint8Array([b]));c.close()}});
 const output:StreamEvent[]=[];const terminal=await readStreamEvents(new Response(stream,{headers:{"content-type":"text/event-stream"}}),e=>output.push(e));expect(output).toEqual(events);expect(terminal).toEqual(events.at(-1));
});
it("truncated terminal is not success and aborted response stops waiting",async()=>{
 const trunc=new Response('data: {"type":"terminal","status":"success"}',{headers:{"content-type":"text/event-stream"}});
 await expect(readStreamEvents(trunc,()=>{})).rejects.toThrow("连接中断");
 const controller=new AbortController();const pending=new ReadableStream<Uint8Array>({start(){}});const result=readStreamEvents(new Response(pending,{headers:{"content-type":"text/event-stream"}}),()=>{},controller.signal);controller.abort();await expect(result).rejects.toThrow();
});
