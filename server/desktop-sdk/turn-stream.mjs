// Ordered verifier for the SDK's durable events + WorkAsis-owned transient feed.
// The model may retry before emitting body text, never append a retry to an
// already published draft. A caller can replace a draft in a new verified run.
const MAX_TEXT=100_000;
const allowedTool='mcp__workasis__read_history';
const integer=Number.isSafeInteger;
function requireFact(ok) {
  if(!ok) throw new Error('DSH SDK 流式协议错误');
}
function body(content){
  return Array.isArray(content)?content.filter(b=>b.type==='text'&&typeof b.text==='string').map(b=>b.text).join(''):'';
}
export class SdkTurnStream {
  constructor({history,covered,writing,revision,onText,onProgress,observe}) {
    this.history=history;this.covered=covered;this.writing=writing;this.revision=revision;
    this.onText=onText;this.onProgress=onProgress;this.observe=observe;
    this.start=Date.now();this.count=0;this.textChars=0;this.reasoningEvents=0;this.toolEvents=0;
    this.calls=new Set();this.entered=new Set();this.running=false;this.published='';this.result='';this.notify('connecting');
  }
  notify(phase,event,observed=false){
    if(observed){this.lastObservedAt=Date.now();this.observe();}
    try{this.onProgress?.({phase,event,elapsedMs:Date.now()-this.start,observedTextChars:this.textChars,
      observedReasoningEvents:this.reasoningEvents,observedToolEvents:this.toolEvents,
      lastObservedAt:this.lastObservedAt,running:this.running});}catch{/* metadata observer cannot change execution */}
  }
  historyComplete(){return this.history.notes.every(n=>this.covered.has(n.date));}
  emit(text){
    if(!text)return;
    requireFact(this.published.length+text.length<=MAX_TEXT);
    this.published+=text;this.onText?.(text);
  }
  frame(a){
    requireFact(++this.count<=20000&&a&&integer(a.revision)&&typeof a.attemptId==='string');
    // Private SDK process owns one stable Agent/session. A replayed or stale
    // revision cannot advance it, and an unexpected lifecycle reset fails closed.
    if(a.revision<=this.revision)return; // duplicate notification is not progress
    requireFact(a.revision===this.revision+1);this.revision=a.revision;
    if(a.type==='start'){
      requireFact(!this.active&&!this.finished&&integer(this.turn)&&a.turn===this.turn&&a.step===this.step&&integer(this.step)&&!this.published);
      // For scoped review, do not publish preliminary tool-use narrative. A
      // complete history read is a prerequisite for any visible draft.
      this.active={id:a.attemptId,index:0,text:'',visible:this.historyComplete(),turn:a.turn,step:a.step};
      this.notify('running','attempt-start',true);return;
    }
    const active=this.active;
    requireFact(active&&a.attemptId===active.id&&a.index===active.index);
    if(a.type==='chunk'){
      active.index++;
      const c=a.chunk;requireFact(c&&typeof c.type==='string');
      if(c.type==='text-delta'){
        requireFact(typeof c.text==='string');
        if(c.text){active.text+=c.text;requireFact(active.text.length<=MAX_TEXT);
          this.textChars+=c.text.length;this.notify('output','text-delta',true);
          if(active.visible)this.emit(c.text);
        }
      }else if(c.type==='reasoning-delta'&&c.nonempty===true){
        this.reasoningEvents++;this.notify('running','reasoning-delta',true);
      }else if(c.type==='tool-call-delta'){
        requireFact(!this.writing&&!this.published);
        this.toolEvents++;this.notify('tool','tool-delta',true);
      }else if(c.type==='usage')this.notify('running','usage',true);
      else requireFact(['reasoning-delta','block-start','block-end','finish'].includes(c.type));
    }else if(a.type==='end'){
      if(a.outcome?.kind==='committed'){
        requireFact(a.outcome.eventType===active.settlement?.type&&a.outcome.seq===active.settlement.seq);
        if(a.outcome.eventType==='assistant/attempt')requireFact(!this.published);
      }else{
        requireFact(a.outcome?.kind==='abandoned'&&!this.published);
      }
      this.active=undefined;this.notify('running','attempt-end',true);
    }else requireFact(false);
  }
  event(e){
    requireFact(++this.count<=20000&&e&&integer(e.seq)&&typeof e.type==='string');
    if(this.lastSeq!==undefined){if(e.seq<=this.lastSeq)return;requireFact(e.seq===this.lastSeq+1);}
    this.lastSeq=e.seq;const d=e.data;
    if(e.type==='turn/start'){
      requireFact(this.turn===undefined&&integer(d?.turn));
      this.turn=d.turn;this.running=true;this.notify('running','turn-start',true);
      return;
    }
    if(e.type==='user/message'){
      if(typeof d?.id==='string')this.entered.add(d.id);return;
    }
    if(e.type==='request/header'){
      const tools=d?.header?.tools??[];
      requireFact(Array.isArray(tools)&&tools.every(t=>!this.writing&&t.name===allowedTool));
    }
    if(e.type==='tool/call'){
      requireFact(!this.writing&&d?.name===allowedTool&&!this.published);
      this.calls.add(d.callId);this.toolEvents++;this.notify('tool','tool-call',true);
      return;
    }
    if(e.type==='tool/result'){
      requireFact(!this.writing);
      const m=d?.message;
      if(!this.calls.has(m?.toolCallId)||m.isError)return;
      const value=JSON.parse(body(m.content));
      requireFact(value.domain===this.history.domain&&value.from>=this.history.from&&value.to<=this.history.to&&Array.isArray(value.notes));
      for(const row of value.notes){
        requireFact(this.history.notes.some(n=>n.date===row.date&&n.text===row.text));
        this.covered.add(row.date);
      }
      this.toolEvents++;this.notify('tool','tool-result',true);return;
    }
    if(!integer(this.turn)||d?.turn!==this.turn)return;
    if(e.type==='step/start'){
      requireFact(integer(d.step)&&!this.active);this.step=d.step;this.notify('running','step-start',true);
    }else if(e.type==='assistant/message'||e.type==='assistant/attempt'){
      const a=this.active;
      requireFact(a&&a.turn===d.turn&&a.step===d.step&&!a.settlement);
      a.settlement={type:e.type,seq:e.seq};
      if(e.type==='assistant/attempt'){requireFact(!this.published);return;}
      const text=body(d?.message?.content);
      if(d.interrupted)throw new Error('SDK 未确认当前请求完整结束');
      // A durable final message is evidence of settlement, not a streaming
      // substitute. Reject a dropped or unsupported transient text feed.
      requireFact(text===a.text&&text.length<=MAX_TEXT);
      this.result=text;
      this.notify(text?'output':'running','assistant-message',true);
    }else if(e.type==='step/end'){
      this.notify('running','step-end',true);
    }else if(e.type==='turn/end'){
      requireFact(!this.active&&!this.finished);
      this.running=false;this.finished=d.reason?.kind;this.notify('finished','turn-end',true);
    }
  }
  validate(receipt){
    if(!this.entered.has(receipt?.messageId)||this.finished!=='completed')
      throw new Error('SDK 未确认当前请求完整结束');
    if(!this.historyComplete())throw new Error('模型未完整读取本次复盘历史，未保存草稿');
    if(!this.result.trim())throw new Error('SDK 未返回有效正文');
    // Ordinary text for the final attempt must have come through the same live
    // channel; a missing/dropped feed cannot silently become a buffered reply.
    requireFact(this.published===this.result);
    return this.result.trim();
  }
}
