import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {writeProfile} from './profile.mjs';
const ROOT = () => process.cwd();
const MAX_LINE = 16 * 1024 * 1024;
import {SdkTurnStream} from './turn-stream.mjs';

export class DesktopSdkClient {
  constructor({key,model,history,root=ROOT(),testPreload,writing=false,testTiming}) {
    if (!key) throw new Error('尚未配置 DeepSeek API Key');
    if(testPreload&&!/^sk-fixture-/.test(key))throw new Error('SDK 隔离验收只允许合成凭据');
    this.pending = new Map(); this.nextId=0; this.closed=false; this.busy=false; this.revision=0;
    this.writing=writing; this.testTiming=testPreload?testTiming:undefined;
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
      const patch=writeProfile(this.directory,snapshot,process.execPath,scriptDir,writing);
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
          catch(error) { this.fail(error instanceof Error && /^DSH SDK|^SDK 未确认/.test(error.message)?error:new Error('DSH SDK 协议错误')); }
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
      const timer=timeout===null?undefined:setTimeout(()=>this.fail(new Error('DSH SDK 请求超时，不自动重试')),timeout);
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
    } else if(msg.params?.sessionId===this.id && this.busy && this.stream){
      if(msg.method==='session.event')this.stream.event(msg.params.event);
      else if(msg.method==='workasis.assistantStream')this.stream.frame(msg.params.frame);
    }
  }
  async turn(message,signal,options={}){
    if(this.busy||this.closed)throw new Error('SDK 会话不可用');
    signal?.throwIfAborted();
    this.busy=true;
    const abort=()=>this.fail(new Error('AI 已取消'));
    signal?.addEventListener('abort',abort,{once:true});
    const idleMs=this.testTiming?.idleMs??120_000;
    const maxIdleMs=this.testTiming?.maxIdleMs??210_000;
    const hardMs=this.testTiming?.hardMs??(this.writing?360_000:600_000);
    let idleTimer,hardTimer;
    const scheduleIdle=()=>{
      clearTimeout(idleTimer);
      idleTimer=setTimeout(()=>{
        // Alive process alone does not imply model progress. Allow one bounded
        // silent interval, without resetting the true last-observed timestamp.
        this.stream?.notify('waiting','running-status');
        if(!this.stream?.running){this.fail(new Error('DSH SDK 长时间没有新输出'));return;}
        idleTimer=setTimeout(()=>this.fail(new Error('DSH SDK 长时间没有新输出，超过静默等待上限')),Math.max(0,maxIdleMs-idleMs));
      },idleMs);
    };
    const stream=new SdkTurnStream({history:this.history,covered:this.covered,writing:this.writing,
      revision:this.revision,onText:options.onText,onProgress:options.onProgress,observe:scheduleIdle});
    this.stream=stream;
    try{
      await this.ready;signal?.throwIfAborted();
      stream.notify('queued');scheduleIdle();
      hardTimer=setTimeout(()=>this.fail(new Error('DSH SDK 生成达到总时间上限')),hardMs);
      const receipt=await this.rpc('session/prompt',{sessionId:this.id,contentBlocks:[{type:'text',text:message}]});
      if(typeof receipt?.messageId!=='string')throw new Error('缺少 SDK 入队回执');
      // Turn lifetime is supervised by real event idle + hard bounds, not by
      // an absolute 120s RPC deadline which aborts healthy streaming.
      await this.rpc('session/wait',{sessionId:this.id},null);
      signal?.throwIfAborted();
      const result=stream.validate(receipt);
      this.revision=stream.revision;
      return result;
    }catch(error){this.fail(error);throw error;}
    finally{clearTimeout(idleTimer);clearTimeout(hardTimer);this.stream=undefined;this.busy=false;signal?.removeEventListener('abort',abort);}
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
