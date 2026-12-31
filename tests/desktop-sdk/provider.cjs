'use strict';
// Hermetic provider. Any non-inference fetch fails; never send network traffic.
const assert=require('node:assert/strict');
function line([event,data]){return 'event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n';}
function frames(items){
  return new Response(items.map(line).join(''),{headers:{'content-type':'text/event-stream'}});
}
// Provider emits real SSE chunks, separated by a deterministic delay. The
// SDK plugin must expose the first body chunk while the HTTP body is still open.
function delayedFrames(before,after,delay=300){
  let timer;
  return new Response(new ReadableStream({
    start(controller){const enc=new TextEncoder();controller.enqueue(enc.encode(before.map(line).join('')));
      timer=setTimeout(()=>{controller.enqueue(enc.encode(after.map(line).join('')));controller.close();},delay);},
    cancel(){clearTimeout(timer);}
  }),{headers:{'content-type':'text/event-stream'}});
}
function packet(body){
  for(const message of body.messages){
    const blocks=typeof message.content==='string'?[{text:message.content}]:message.content??[];
    for(const b of blocks){
      if(typeof b.text!=='string')continue;
      const i=b.text.lastIndexOf('\n{"scope":');
      if(i>=0)return JSON.parse(b.text.slice(i+1));
    }
  }
}

global.fetch=async (resource,opts)=>{
  const url=String(resource);
  if(url.endsWith('/models'))return new Response(JSON.stringify({data:[{id:'deepseek-flash',object:'model'}]}),{headers:{'content-type':'application/json'}});
  assert.match(url,/\/messages$/);
  const body=JSON.parse(opts.body);
  // Test real model schema projection, not merely successful SDK handshake.
  const names=(body.tools||[]).map(t=>t.name);
  const writing=packet(body);
  assert.deepEqual(names, writing||JSON.stringify(body.messages).includes('WRITE_NO_TOOLS_FIXTURE')?[]:['mcp__workasis__read_history']);
  const last=body.messages.at(-1);
  const all=JSON.stringify(body.messages);
  assert.ok(!all.includes('OUTSIDE_PERIOD_DECOY'));
  // The actual SDK receives only the fixed setup canary. Deliberately fail
  // a synthetic credential without calling any real provider.
  if (all.includes('只回复 ok，不读取任何资料')) {
    assert.equal(body.messages.filter(message=>message.role==="user").length,1);
    assert.ok(!all.includes('fixture-work-history'));
    if(process.env.DEEPSEEK_API_KEY==='sk-fixture-failure') return new Response(
      JSON.stringify({type:'error',error:{type:'authentication_error',message:'synthetic credential rejected'}}),
      {status:401,headers:{'content-type':'application/json'}});
  }

  if(all.includes('CANCEL_FIXTURE')) await new Promise((resolve,reject)=>{const t=setTimeout(resolve,5000);opts.signal?.addEventListener('abort',()=>{clearTimeout(t);reject(new Error('cancelled'))},{once:true});});
  const usage={input_tokens:1,output_tokens:1};
  const common=[['message_start',{type:'message_start',message:{id:'fixture-message',type:'message',role:'assistant',model:'deepseek-flash',content:[],stop_reason:null,usage}}]];
  if (writing) {
    assert.ok(all.includes('每行一个完整 JSON 对象')&&all.includes('第一字段必须 type'),'canonical direct-writing protocol is model-visible');
    // Only these two invented facts drive the direct writing fixture; all source
    // IDs and goal links come from the actual frozen request, never hardcoded.
    const rows=writing.facts.groups.flatMap(g=>g.rows);
    const specs=[
      {quote:'本人负责客户验收，耗时缩短至40秒',text:'我负责客户验收，耗时缩短至40秒。'},
      {quote:'本人负责验证，吞吐量提升3倍',text:'我负责验证，吞吐量提升3倍。'}
    ];
    const section=writing.scope.mode==='award'?'':'一、我对团队、商业、客户成功的关键个人贡献';
    const blocks=specs.flatMap(v=>{
      const source=rows.find(r=>typeof r[3]==='string'&&r[3].includes(v.quote));
      return source?[{type:'block',section,text:v.text,kind:'contribution',role:'负责',stage:'已交付',citations:[{id:source[0],quote:v.quote}]}]:[];
    });
    assert.equal(blocks.length,2,'synthetic writing facts present');
    const chosen=new Set(blocks.flatMap(b=>b.citations.map(c=>c.id)));
    const coverage=writing.facts.groups.filter(g=>g.rows.length&&!g.rows.some(r=>chosen.has(r[0])))
      .map(g=>({goalId:g.goalId,status:writing.scope.mode==='award'?'not-selected':'no-supported-outcome',sourceIds:[g.rows[0][0]],reason:'代表材料无其他可证成果'}));
    const end={type:'end',checks:blocks.map((_,index)=>({index,passed:true,reason:'原文核对'})),coverage};
    const start=['content_block_start',{type:'content_block_start',index:0,content_block:{type:'text',text:''}}];
    const delta=v=>['content_block_delta',{type:'content_block_delta',index:0,delta:{type:'text_delta',text:JSON.stringify(v)+'\n'}}];
    const finish=[['content_block_stop',{type:'content_block_stop',index:0}],['message_delta',{type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage}],['message_stop',{type:'message_stop'}]];
    return delayedFrames([...common,start,delta(blocks[0])],[delta(blocks[1]),delta(end),...finish]);
  }
  if(all.includes('STREAM_FIXTURE')){
    const reasoning=all.includes('REASONING_STREAM_FIXTURE');
    const prefix=reasoning?[
      ['content_block_start',{type:'content_block_start',index:0,content_block:{type:'thinking',thinking:''}}],
      ['content_block_delta',{type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:'PRIVATE_REASONING_DECOY'}}],
      ['content_block_stop',{type:'content_block_stop',index:0}]
    ]:[];
    const index=reasoning?1:0;
    const start=['content_block_start',{type:'content_block_start',index,content_block:{type:'text',text:''}}];
    const delta=text=>['content_block_delta',{type:'content_block_delta',index,delta:{type:'text_delta',text}}];
    const finish=[['content_block_stop',{type:'content_block_stop',index}],['message_delta',{type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage}],['message_stop',{type:'message_stop'}]];
    return delayedFrames([...common,...prefix,start,delta('首段🙂')],[delta('第二段'),...finish],all.includes('LONG_STREAM_FIXTURE')?132_000:all.includes('STALL_STREAM_FIXTURE')?30_000:all.includes('REASONING_STREAM_FIXTURE')?8_000:300);
  }
  if(all.includes('WRITE_NO_TOOLS_FIXTURE')&&all.includes('INJECT_TOOL_FIXTURE')){
    return frames([...common,
      ['content_block_start',{type:'content_block_start',index:0,content_block:{type:'tool_use',id:'injected-tool',name:'mcp__workasis__read_history',input:{}}}],
      ['content_block_delta',{type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:'{}'}}],
      ['content_block_stop',{type:'content_block_stop',index:0}],
      ['message_delta',{type:'message_delta',delta:{stop_reason:'tool_use',stop_sequence:null},usage}],['message_stop',{type:'message_stop'}]]);
  }
  if(all.includes('WRITE_NO_TOOLS_FIXTURE')){
    return frames([...common,['content_block_start',{type:'content_block_start',index:0,content_block:{type:'text',text:''}}],['content_block_delta',{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'无工具正文'}}],['content_block_stop',{type:'content_block_stop',index:0}],['message_delta',{type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage}],['message_stop',{type:'message_stop'}]]);
  }
  if((all.includes('UNKNOWN_TOOL_FIXTURE')||all.includes('OUTSIDE_QUERY_FIXTURE'))&&!all.includes('tool_result')) {
    return frames([...common,
      ['content_block_start',{type:'content_block_start',index:0,content_block:{type:'tool_use',id:'fixture-invalid-tool',name:all.includes('UNKNOWN_TOOL_FIXTURE')?'bash':'mcp__workasis__read_history',input:{}}}],
      ['content_block_delta',{type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:all.includes('UNKNOWN_TOOL_FIXTURE')?'{}':'{"from":"2026-11-01","to":"2026-12-31"}'}}],
      ['content_block_stop',{type:'content_block_stop',index:0}],['message_delta',{type:'message_delta',delta:{stop_reason:'tool_use',stop_sequence:null},usage}],['message_stop',{type:'message_stop'}]]);
  }
  if(all.includes('READ_FIXTURE_HISTORY')&&!all.includes('fixture-work-history')) {
    return frames([...common,
      ['content_block_start',{type:'content_block_start',index:0,content_block:{type:'tool_use',id:'fixture-tool',name:'mcp__workasis__read_history',input:{}}}],
      ['content_block_delta',{type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:'{"from":"2026-12-01","to":"2026-12-31"}'}}],
      ['content_block_stop',{type:'content_block_stop',index:0}],
      ['message_delta',{type:'message_delta',delta:{stop_reason:'tool_use',stop_sequence:null},usage}],['message_stop',{type:'message_stop'}]]);
  }
  const follow=all.includes('当前小节要求：FOLLOWUP_FIXTURE')||all.includes('\"text\":\"FOLLOWUP_FIXTURE\"');
  const answer=all.includes('READ_FIXTURE_HISTORY') && all.includes('fixture-work-history')
    ? (follow?'follow-up retained history':'verified history'):'fixture reply';
  return frames([...common,
    ['content_block_start',{type:'content_block_start',index:0,content_block:{type:'text',text:''}}],
    ['content_block_delta',{type:'content_block_delta',index:0,delta:{type:'text_delta',text:answer}}],
    ['content_block_stop',{type:'content_block_stop',index:0}],
    ['message_delta',{type:'message_delta',delta:{stop_reason:all.includes('PARTIAL_OUTPUT_FIXTURE')?'max_tokens':'end_turn',stop_sequence:null},usage}],
    ['message_stop',{type:'message_stop'}]]);
};
