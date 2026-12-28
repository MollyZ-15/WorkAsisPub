'use strict';
// Hermetic provider. Any non-inference fetch fails; never send network traffic.
const assert=require('node:assert/strict');
function frames(items){
  return new Response(items.map(([event,data])=>'event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
}
global.fetch=async (resource,opts)=>{
  const url=String(resource);
  if(url.endsWith('/models'))return new Response(JSON.stringify({data:[{id:'deepseek-flash',object:'model'}]}),{headers:{'content-type':'application/json'}});
  assert.match(url,/\/messages$/);
  const body=JSON.parse(opts.body);
  // Test real model schema projection, not merely successful SDK handshake.
  const names=(body.tools||[]).map(t=>t.name);
  assert.deepEqual(names,['mcp__workasis__read_history']);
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
