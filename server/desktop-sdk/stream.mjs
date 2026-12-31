// WorkAsis-owned SDK notification. The pinned DSH exposes this process-local
// event to plugins but not its SDK protocol. Multiplex the narrow projection
// on the same ordered stdio writable as the SDK's own JSON-RPC notifications.
// No provider payload, tool arguments or reasoning text leaves this projection.
export const name = 'workasis-sdk-stream';
export function apply(ctx) {
  const send = (params) => process.stdout.write(JSON.stringify({
    jsonrpc:'2.0', method:'workasis.assistantStream', params
  })+'\n');
  ctx.on('agent/assistant-stream', ({agent,frame}) => {
    const {type,attemptId,revision}=frame;
    let projected;
    if(type==='start') projected={type,attemptId,revision,turn:frame.turn,step:frame.step};
    else if(type==='end') projected={type,attemptId,revision,index:frame.index,outcome:frame.outcome};
    else if(type==='chunk') {
      const chunk=frame.chunk;
      // Include every frame index; non-content frames are needed for ordering.
      let safe={type:chunk.type};
      if(chunk.type==='text-delta') safe.text=chunk.text;
      else if(chunk.type==='reasoning-delta') safe.nonempty=chunk.text.length>0;
      projected={type,attemptId,revision,index:frame.index,chunk:safe};
    } else return;
    send({sessionId:String(agent.session.id),frame:projected});
  }, {global:true});
  ctx.provide('workasisSdkStream',true);
}
