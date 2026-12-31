import {describe,it,expect} from "vitest";
import {readWritingSse} from "@/lib/performance/writing-sse";
const bytes=new TextEncoder();
function stream(wire:string,chunk=1){
 const data=bytes.encode(wire);let offset=0;
 return new ReadableStream<Uint8Array>({pull(c){
  if(offset>=data.length){c.close();return;}
  c.enqueue(data.slice(offset,offset+chunk));offset+=chunk;
 }});
}
describe("writing SSE wire and preview",()=>{
 it("decodes split UTF8, CRLF, comments, multi-line data and terminal result exactly once",async()=>{
  const seen:string[]=[],progress:number[]=[];
  const result=await readWritingSse<{reviewed:true},number>(stream(
   ":heartbeat\r\n\r\ndata:{\"progress\":1}\r\n\r\ndata: {\"preview\":\r\ndata: {\"content\":\"测试正文\\n第二行\",\"verified\":false}}\r\n\r\n"+
   'data: {"result":{"reviewed":true}}\n\ndata: {"result":{"reviewed":false}}\n\n',
  ),{onPreview:p=>seen.push(p.content),onProgress:p=>progress.push(p)});
  expect(seen).toEqual(["测试正文\n第二行"]);expect(progress).toEqual([1]);expect(result).toEqual({reviewed:true});
 });
 it("keeps last ordinary preview on error and never treats raw/verified preview as text",async()=>{
  const seen:string[]=[];
  await expect(readWritingSse(stream('data: {"preview":{"content":"收到正文","verified":false}}\n\n'+
   'data: {"preview":{"content":"错误预览","verified":true}}\n\ndata: {"error":"引用不一致"}\n\n',3),{onPreview:p=>seen.push(p.content)})).rejects.toThrow("引用不一致");
  expect(seen).toEqual(["收到正文"]);
 });
 it("rejects premature EOF including incomplete terminal frame, retains complete prior preview",async()=>{
  const seen:string[]=[];
  await expect(readWritingSse(stream('data: {"preview":{"content":"已接收","verified":false}}\n\ndata: {"result":{"reviewed":true}}\n',2),{onPreview:p=>seen.push(p.content)})).rejects.toThrow("连接中断");
  expect(seen).toEqual(["已接收"]);
 });
});
