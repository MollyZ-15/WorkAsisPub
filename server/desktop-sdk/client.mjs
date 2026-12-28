import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {writeProfile} from './profile.mjs';
const ROOT = () => process.cwd();
const MAX_LINE = 16 * 1024 * 1024;
const allowedTool = 'mcp__workasis__read_history';

export class DesktopSdkClient {
  constructor({key,model,history,root=ROOT(),testPreload}) {
    if (!key) throw new Error('尚未配置 DeepSeek API Key');
    this.pending = new Map(); this.nextId=0; this.events=[]; this.closed=false; this.busy=false;
    this.id=randomUUID();
    this.history=history;this.covered=new Set();
    const scriptDir=path.join(root,'server','desktop-sdk');
    const bin=path.join(root,'node_modules','@deepseek-ai','dsh','lib','bin.js');
    const version=JSON.parse(readFileSync(path.join(bin,'..','..','package.json'),'utf8')).version;
    if(version !== '0.2.2-rc.3') throw new Error('DSH SDK 版本不匹配');
    this.directory=mkdtempSync(path.join(os.tmpdir(),'workasis-sdk-'));
    try {
      const snapshot=path.join(this.directory,'history.json');
      writeFileSync(snapshot,JSON.stringify(history),{mode:0o600});
      const patch=writeProfile(this.directory,snapshot,process.execPath,scriptDir);
      // Explicit allowlist: do not inherit user environment files, vault, generic
      // credentials, DSH desktop settings, Node injection flags, or proxy overrides.
      const env={DSH_HOME:path.join(this.directory,'dsh'),DSH_TELEMETRY_DISABLED:'1',DSH_MAX_TOKENS_AS_SUCCESS:'false',DSH_PRIMARY_RUNTIME:'',DEEPSEEK_API_KEY:key};
      for(const name of ['SystemRoot','WINDIR','ComSpec','TEMP','TMP','TMPDIR','SystemDrive','LANG','TZ','HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','NO_PROXY','no_proxy','ALL_PROXY','all_proxy']) {
        if(process.env[name]) env[name]=process.env[name];
      }
      for(const name of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy']) {
        if(env[name] && !/^https?:\/\//i.test(env[name])) throw new Error('当前代理协议不受 SDK 支持，请在公司许可的代理环境配置后重试');
      }
      // A separate home prevents fallback credential lookup in the user's home.
      env.HOME=this.directory; env.USERPROFILE=this.directory;
      env.APPDATA=this.directory; env.LOCALAPPDATA=this.directory;
      env.PATH=[path.dirname(process.execPath),process.platform==='win32'?path.join(env.SystemRoot||'C:\\Windows','System32'):'/usr/bin:/bin'].join(path.delimiter);
      const args=['--require',path.join(scriptDir,'no-listen.cjs')];
      if(testPreload) args.push('--require',testPreload);
      args.push(bin,'--profile','sdk','--patch',patch);
      this.child=spawn(process.execPath,args,{env,cwd:this.directory,windowsHide:true,stdio:['pipe','pipe','pipe']});
      this.exited=new Promise(resolve=>this.child.once('close',resolve));
      this.child.on('error',()=>this.fail(new Error('DSH SDK 无法启动')));
      this.child.once('close',()=>this.fail(new Error('DSH SDK 已退出')));
      this.child.stdin.on('error',()=>this.fail(new Error('DSH SDK 管道断开')));
      // Provider diagnostics may contain prompt content; never print or persist them.
      this.child.stderr.resume();
      let buffer='';
      this.child.stdout.setEncoding('utf8');
      this.child.stdout.on('data', chunk=>{
        buffer+=chunk;
        if(buffer.length>MAX_LINE) return this.fail(new Error('DSH SDK 帧超限'));
        let end;
        while((end=buffer.indexOf('\n'))>=0){
          const line=buffer.slice(0,end); buffer=buffer.slice(end+1);
          if(!line.trim()) continue;
          try { this.receive(JSON.parse(line)); }
          catch { this.fail(new Error('DSH SDK 协议错误')); }
        }
      });
      this.ready=this.rpc('initialize',{cwd:this.directory,provider:'deepseek-official',model,maxTokens:8192,approvalRequests:true,capabilities:{userQuestions:true}},30000)
        .then(r=>{if(r?.serverInfo?.name!=='deepseek-harness-sdk-runtime'||r.serverInfo.version!=='0.0.1') throw new Error('DSH SDK 握手不兼容');});
    } catch(error) {rmSync(this.directory,{recursive:true,force:true});throw error;}
  }
  fail(error){
    this.closed=true;
    for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(error);}
    this.pending.clear();
    if(this.child?.exitCode===null && this.child.signalCode===null) this.child.kill();
  }
  send(msg){if(this.closed)throw new Error('DSH SDK 连接已关闭');this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n');}
  rpc(method,params,timeout=120000){
    if(this.closed)return Promise.reject(new Error('DSH SDK 连接已关闭'));
    const id=++this.nextId;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>this.fail(new Error('DSH SDK 请求超时，不自动重试')),timeout);
      this.pending.set(id,{resolve,reject,timer});
      try{this.send({id,method,params});}catch(error){this.fail(error);}
    });
  }
  receive(msg){
    if(msg.jsonrpc!=='2.0')throw Error('protocol');
    if(msg.method && msg.id!==undefined){
      const result=msg.method==='approval/request' ? {outcome:'rejected'} : msg.method==='user-question/ask' ? {cancelled:true} : undefined;
      this.send(result ? {id:msg.id,result}:{id:msg.id,error:{code:-32601,message:'Not allowed'}});
    } else if(msg.id!==undefined){
      const p=this.pending.get(msg.id);if(!p)return;
      clearTimeout(p.timer);this.pending.delete(msg.id);
      // Do not expose provider error payload, which may include sensitive inputs.
      if(msg.error)p.reject(new Error('DSH SDK 执行失败，请检查模型配置、代理及配额'));
      else p.resolve(msg.result);
    } else if(msg.method==='session.event' && msg.params?.sessionId===this.id && this.busy){
      if(this.events.length>20000)throw Error('too many events');
      const event=msg.params.event;
      if(event.type==='tool/call' && event.data?.name!==allowedTool)throw Error('unauthorised tool');
      const tools=event.type==='request/header' ? event.data?.header?.tools ?? [] : [];
      if(tools.some(tool=>tool.name!==allowedTool))throw Error('unexpected tool surface');
      this.events.push(event);
    }
  }
  async turn(message,signal){
    if(this.busy||this.closed)throw new Error('SDK 会话不可用');
    signal?.throwIfAborted();
    this.busy=true;this.events=[];
    const abort=()=>this.fail(new Error('AI 已取消'));
    signal?.addEventListener('abort',abort,{once:true});
    try{
      await this.ready;signal?.throwIfAborted();
      const receipt=await this.rpc('session/prompt',{sessionId:this.id,contentBlocks:[{type:'text',text:message}]});
      if(typeof receipt?.messageId!=='string')throw new Error('缺少 SDK 入队回执');
      await this.rpc('session/wait',{sessionId:this.id});
      signal?.throwIfAborted();
      // One prompt in flight per private process. Locate its exact entered user
      // message and only accept a completed turn and final assistant text after it.
      const started=this.events.filter(e=>e.type==='turn/start');
      const entered=this.events.findIndex(e=>e.type==='user/message'&&e.data?.id===receipt.messageId);
      const finished=this.events.filter(e=>e.type==='turn/end');
      if(started.length!==1||entered<0||finished.length!==1||finished[0].data.turn!==started[0].data.turn||
        finished[0].data.reason?.kind!=='completed')throw new Error('SDK 未确认当前请求完整结束');
      const calls=new Set(this.events.slice(entered+1).filter(e=>e.type==='tool/call'&&e.data.name===allowedTool).map(e=>e.data.callId));
      for (const e of this.events.slice(entered+1).filter(e=>e.type==='tool/result')) {
        const m=e.data.message;
        if(!calls.has(m.toolCallId)||m.isError) continue;
        const value=JSON.parse(m.content.filter(b=>b.type==='text').map(b=>b.text).join(''));
        if(value.domain!==this.history.domain||value.from<this.history.from||value.to>this.history.to)throw new Error('历史证据范围不一致');
        for(const row of value.notes){
          if(!this.history.notes.some(n=>n.date===row.date&&n.text===row.text))throw new Error('历史证据未校验');
          this.covered.add(row.date);
        }
      }
      if(this.history.notes.some(n=>!this.covered.has(n.date))) throw new Error('模型未完整读取本次复盘历史，未保存草稿');
      const assistants=this.events.slice(entered+1).filter(e=>e.type==='assistant/message'&&e.data?.turn===started[0].data.turn&&!e.data.interrupted);
      const last=assistants.at(-1)?.data?.message?.content;
      const result=Array.isArray(last)?last.filter(b=>b.type==='text').map(b=>b.text).join('').trim():'';
      if(!result||result.length>100000)throw new Error('SDK 未返回有效正文');
      return result;
    }catch(error){this.fail(error);throw error;}
    finally{this.busy=false;signal?.removeEventListener('abort',abort);}
  }
  async close(){
    if(this.closing) return this.closing;
    return this.closing=this.finishClose();
  }
  async finishClose(){
    if(!this.closed){try{await this.rpc('shutdown',undefined,3000);}catch{}}
    this.child.stdin.end();
    const timer=setTimeout(()=>this.child.kill('SIGKILL'),3000);
    await this.exited;
    clearTimeout(timer);
    rmSync(this.directory,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
}
