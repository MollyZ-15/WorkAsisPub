"use client";

import { useRef, useState } from "react";
import useSWR from "swr";
import type { AIRuntimeState } from "@/lib/agent/ai-runtime";

interface AiState {
  enabled: boolean;
  desktopSdk?: {configured:boolean;model:string;secureStorage:boolean;remembered:boolean;unreadable:boolean;connectionVerified:boolean};
}
interface Health {
  ok: boolean;
  provider?: string;
  model?: string;
  failures: string[];
}
interface AiConfig {
  ready: boolean;
  runtime?: AIRuntimeState;
}

const jsonFetcher = async <T,>(url: string): Promise<T> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error("读取 AI 状态失败");
  return (await res.json()) as T;
};

function runtimeLabel(runtime: AIRuntimeState): string {
  switch (runtime.status) {
    case "off": return "未启用";
    case "external": return runtime.healthy ? "外部模式(健康)" : "外部模式(代理不可达)";
    case "stopped": return "未运行";
    case "starting": return `启动中:${runtime.stage}`;
    case "ready": return `运行中(PID ${runtime.pid})`;
    case "dead": return "异常,已停止自动重试";
    case "blocked": return "异常:端口被占用";
  }
}

/**
 * AI(dsh)设置卡片:全局开关(默认关)、显式连接测试、撤销全部连接。
 * 模型与凭据由 dsh 原生设置管理(浮窗内的官方设置页),
 * 这里只控制「是否允许执行」与连接健康。
 * 「运行时」区块展示本机 dsh 进程状态;启动失败时给出原因、日志尾部与手动重试。
 */
export default function AiCard() {
  const { data, error, mutate } = useSWR<AiState>("/api/settings/ai", jsonFetcher);
  const { data: config, mutate: mutateConfig } = useSWR<AiConfig>("/api/ai/config", jsonFetcher, {
    refreshInterval: 15000,
  });
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState<Health | null>(null);
  const [testing, setTesting] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const enabled = data?.enabled ?? false;
  const runtime = config?.runtime;

  const toggle = async () => {
    setBusy(true);
    try {
      await fetch("/api/settings/ai", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !enabled }),
      });
      await Promise.all([mutate(), mutateConfig()]);
    } finally {
      setBusy(false);
    }
  };

  const retryRuntime = async () => {
    setRetrying(true);
    try {
      await fetch("/api/ai/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ retry: true }),
      });
      await mutateConfig();
    } finally {
      setRetrying(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setHealth(null);
    try {
      const res = await fetch("/api/ai/health");
      setHealth((await res.json()) as Health);
    } catch {
      setHealth({ ok: false, failures: ["请求失败"] });
    } finally {
      setTesting(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/settings/ai/revoke", { method: "POST" });
      if (!response.ok) return;
      setRevoked(true);
      setTimeout(() => setRevoked(false), 3000);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <section className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
    <h2 className="font-bold">AI 助手</h2>
    <p role={error?"alert":"status"} className="mt-2 text-[var(--muted-foreground)]">{error ? "AI 设置读取失败，请重试。" : "正在读取 AI 配置…"}</p>
    {error && <button type="button" className="mt-3 rounded-lg border border-[var(--border)] px-3 py-2" onClick={()=>void mutate()}>重试</button>}
  </section>;
  if (data.desktopSdk) return <DesktopSDKCard state={data} update={async next => {
    if(next) await mutate(next,{revalidate:false});
    else await mutate();
    await mutateConfig();
  }} />;
  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-bold">AI(dsh)</h2>
        <span
          className="flex items-center gap-1.5 rounded-full bg-[var(--muted)] px-2.5 py-1 text-[11px] font-semibold text-[var(--muted-foreground)]"
        >
          <span className={`h-2 w-2 rounded-full ${enabled ? "bg-[#2F9E63]" : "bg-[var(--muted-foreground)]"}`} />
          {enabled ? "已开启" : "已关闭"}
        </span>
      </div>
      <p className="mt-2 text-[13px] text-[var(--muted-foreground)]">
        模型与凭据在 AI 浮窗的官方设置页管理。关闭时:手动功能与数据不受影响,
        设置与连接测试仍可用,新的 AI 执行被全部拦截。
        撤销全部连接后，所有浏览器需退出并重新登录才能再次访问 AI。
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={toggle}
          disabled={busy}
          className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50"
        >
          {enabled ? "关闭 AI" : "开启 AI"}
        </button>
        <button
          type="button"
          onClick={testConnection}
          disabled={testing}
          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[13px] disabled:opacity-50"
        >
          {testing ? "测试中…" : "连接测试"}
        </button>
        <button
          type="button"
          onClick={revoke}
          disabled={busy}
          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[13px] text-[#E5484D] disabled:opacity-50"
        >
          {revoked ? "已撤销全部连接" : "撤销全部连接"}
        </button>
      </div>
      {health !== null && (
        <p className={`mt-2 text-[12.5px] ${health.ok ? "text-[#2F9E63]" : "text-[#E5484D]"}`}>
          {health.ok
            ? `连接正常:${health.provider}/${health.model}`
            : `连接异常:${health.failures.join(";") || "provider 未配置或不可路由"}`}</p>
      )}
      {enabled && runtime !== undefined && (
        <div className="mt-3 rounded-lg border border-[var(--border)] p-3 text-[12.5px]">
          <p>运行时:{runtimeLabel(runtime)}</p>
          {(runtime.status === "dead" || runtime.status === "blocked") && (
            <div className="mt-2 space-y-2">
              <p className="text-[#E5484D]">{runtime.error.message}</p>
              {runtime.error.detail !== undefined && (
                <p className="text-[var(--muted-foreground)]">{runtime.error.detail}</p>
              )}
              {runtime.error.logTail.length > 0 && (
                <pre className="max-h-40 overflow-auto rounded bg-[var(--muted)] p-2 text-[11px] leading-relaxed whitespace-pre-wrap">
                  {runtime.error.logTail.join("\n")}
                </pre>
              )}
              <button
                type="button"
                onClick={retryRuntime}
                disabled={retrying}
                className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-[12px] disabled:opacity-50"
              >
                {retrying ? "重试中…" : "重试启动"}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

type Action = "configure" | "clear" | "test" | "enable" | "disable";
type Notice = { text: string; error: boolean };
const buttonClass = "min-h-10 rounded-lg border border-[var(--border)] px-3 py-2 text-[0.95em] font-medium disabled:cursor-not-allowed disabled:opacity-45";
const primaryButton = buttonClass + " bg-[var(--primary)] text-white";
const labels: Record<Action, string> = {
  configure: "保存凭据", clear: "清除凭据", test: "连接测试", enable: "授权开启 AI", disable: "关闭 AI",
};
const pending: Record<Action, string> = {
  configure: "正在保存凭据…", clear: "正在清除凭据…", test: "正在连接测试…", enable: "正在开启 AI…", disable: "正在关闭 AI…",
};

function DesktopSDKCard({state, update}:{state:AiState; update:(next?:AiState)=>Promise<void>}) {
  const sdk=state.desktopSdk!;
  const [key,setKey]=useState("");
  const [model,setModel]=useState(sdk.model);
  const [remember,setRemember]=useState(sdk.remembered);
  const [busy,setBusy]=useState<Action|null>(null);
  const inFlight=useRef(false);
  const [notice,setNotice]=useState<Notice|null>(null);
  const [confirmClear,setConfirmClear]=useState(false);
  const dirty=!!key.trim() || model!==sdk.model || remember!==sdk.remembered;

  async function perform(action:Action) {
    if(inFlight.current) return;
    inFlight.current=true; setBusy(action); setNotice(null);
    try {
      if(action==="test") {
        const res=await fetch("/api/ai/health",{method:"POST",signal:AbortSignal.timeout(40000)});
        const result=await res.json().catch(()=>null) as Health|null;
        if(!res.ok || !result?.ok) throw new Error(result?.failures?.join("；") || "连接测试失败，请检查网络并重试。");
        setNotice({text:`连接测试通过（${result.model ?? model}）。仅发送了固定测试词，现在可以授权开启 AI。`,error:false});
        await update();
        return;
      }
      const body= action==="configure" ? {sdkAction:"configure",key,model,remember}
        : action==="clear" ? {sdkAction:"clear"}
        : {enabled:action==="enable"};
      const res=await fetch("/api/settings/ai",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
      const result=await res.json().catch(()=>null) as (AiState & {error?:string;ok?:boolean})|null;
      if(!res.ok || !result?.ok) throw new Error(result?.error || "操作没有完成，请刷新确认状态后重试。");
      if(action==="configure" || action==="clear") {setKey("");setModel(result.desktopSdk?.model??sdk.model);setRemember(result.desktopSdk?.remembered??false);}
      if(action==="clear") setConfirmClear(false);
      const success: Record<Exclude<Action,"test">,string>={
        configure:result.desktopSdk?.remembered?"凭据已在本机加密保存。请进行连接测试。":"凭据已保存，仅在本次软件运行期间有效。请进行连接测试。",
        clear:"凭据已清除，AI 已关闭，正在执行的 AI 任务已取消。",
        enable:"AI 已开启，可以在首页和复盘中使用；关闭后将停止发送任务资料。",
        disable:"AI 已关闭，正在执行的 AI 任务已取消；手动功能和已有数据保留。",
      };
      setNotice({text:success[action],error:false});
      await update(result.desktopSdk ? result : {...state,enabled:result.enabled});
    } catch(error) {
      const message=error instanceof Error ? error.message : "操作没有完成，请刷新重试。";
      setNotice({text:`${labels[action]}未完成：${message}`,error:true});
      // The server may have changed state before the response was lost;
      // refresh without clobbering the user's input or claiming success.
      await update().catch(()=>{});
    } finally {inFlight.current=false;setBusy(null);}
  }
  function edit() {setNotice(null);setConfirmClear(false);}
  const testReason=!sdk.configured?"请先保存 API Key。":dirty?"请先保存修改后的配置，避免测试旧凭据。":"测试只发送固定的测试词，不读取本地资料，AI 保持当前开关状态。";
  const enableReason=!sdk.configured?"请先保存 API Key。":dirty?"请先保存配置并测试。":!sdk.connectionVerified?"请先进行连接测试并确认通过。":"开启后将向模型服务发送具体任务所需资料；请确认组织允许。";
  return <section className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-5 space-y-4" aria-labelledby="desktop-ai-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="desktop-ai-title" className="font-bold">桌面 AI（DSH SDK）</h2>
      <span className="rounded-full bg-[var(--muted)] px-3 py-1 text-sm font-semibold">{state.enabled && sdk.configured ? "AI 已开启" : "AI 已关闭"}</span>
    </div>
    <p className="text-[var(--muted-foreground)]">不需要 DSH 网页或本地服务端口。未启用时，手动功能照常可用；请仅使用公司允许的模型和数据。</p>
    <fieldset disabled={busy!==null} className="space-y-3 rounded-xl border border-[var(--border)] p-4">
      <legend className="px-2 font-semibold">1. 配置模型和凭据</legend>
      <p className="font-medium">凭据：{sdk.configured ? "已配置" : "未配置"}{sdk.remembered?"（本机加密记住）":""}</p>
      <div className="flex flex-wrap gap-3">
        <label className="block min-w-[12rem] flex-1">模型<select data-ai-input="model" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] p-2" value={model} onChange={e=>{edit();setModel(e.target.value);}}><option value="deepseek-flash">DeepSeek Flash</option><option value="deepseek-v4-pro">DeepSeek V4 Pro</option></select></label>
        <label className="block min-w-[12rem] flex-1">API Key<input data-ai-input="key" type="password" autoComplete="off" spellCheck={false} maxLength={512} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-transparent p-2" value={key} onChange={e=>{edit();setKey(e.target.value);}} placeholder={sdk.configured?"已配置（不回显；更换时重新输入）":"粘贴获准的 DeepSeek API Key"} /></label>
      </div>
      {sdk.secureStorage ? <label className="flex gap-2 items-center"><input data-ai-input="remember" type="checkbox" checked={remember} onChange={e=>{edit();setRemember(e.target.checked);}} />记住本机凭据（操作系统加密）</label> : <p className="text-[var(--muted-foreground)]">当前系统加密存储不可用，凭据只保留在本次软件运行期间。</p>}
      {sdk.unreadable && <p role="alert" className="text-[#E5484D]">原加密凭据无法解密。请清除后重新配置。</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" data-ai-action="configure" disabled={!key.trim()} className={primaryButton} onClick={()=>void perform("configure")}>{busy==="configure"?pending.configure:labels.configure}</button>
        <button type="button" data-ai-action="clear" disabled={!sdk.configured&&!sdk.remembered&&!sdk.unreadable} className={buttonClass+" text-[#E5484D]"} onClick={()=>{setNotice(null);setConfirmClear(true);}}>清除凭据</button>
      </div>
      {!key.trim() && <p className="text-[var(--muted-foreground)]">{sdk.configured?"更换模型或保存方式时，需重新输入 API Key 并保存；不会显示已保存的密钥。":"先输入 API Key 才能保存。没有凭据时无需清除。"}</p>}
      {confirmClear && <div role="alert" className="rounded-lg border border-[var(--border)] p-3 space-y-2">
        <p>确定清除本机 AI 凭据？此操作会关闭 AI 并取消正在执行的 AI 任务，不删除笔记或复盘。若使用启动环境变量提供密钥，请同时移除该变量，以免下次启动重新读取。</p>
        <div className="flex gap-2"><button type="button" data-ai-action="confirm-clear" className={buttonClass+" text-[#E5484D]"} onClick={()=>void perform("clear")}>{busy==="clear"?pending.clear:"确认清除并关闭 AI"}</button><button type="button" className={buttonClass} onClick={()=>setConfirmClear(false)}>取消</button></div>
      </div>}
    </fieldset>
    <fieldset disabled={busy!==null} className="space-y-2 rounded-xl border border-[var(--border)] p-4">
      <legend className="px-2 font-semibold">2. 测试连接</legend>
      <p className={sdk.connectionVerified&&!dirty?"text-[#2F9E63]":"text-[var(--muted-foreground)]"}>{sdk.connectionVerified&&!dirty?"当前配置连接测试已通过。":testReason}</p>
      <button type="button" data-ai-action="test" disabled={!sdk.configured||dirty} className={buttonClass} onClick={()=>void perform("test")}>{busy==="test"?pending.test:"连接测试（仅发送测试词）"}</button>
    </fieldset>
    <fieldset disabled={busy!==null} className="space-y-2 rounded-xl border border-[var(--border)] p-4">
      <legend className="px-2 font-semibold">3. 授权使用 AI</legend>
      <p className="text-[var(--muted-foreground)]">{state.enabled ? "当前已授权。可随时关闭 AI，取消正在执行的任务。" : enableReason}</p>
      <button type="button" data-ai-action={state.enabled?"disable":"enable"} disabled={!state.enabled&&(!sdk.configured||!sdk.connectionVerified||dirty)} className={state.enabled?buttonClass:primaryButton} onClick={()=>void perform(state.enabled?"disable":"enable")}>{busy==="enable"?pending.enable:busy==="disable"?pending.disable:state.enabled?"关闭 AI":"授权开启 AI"}</button>
    </fieldset>
    <div aria-live="polite" className="min-h-6">
      {busy && <p role="status" data-ai-feedback>{pending[busy]}</p>}
      {!busy && notice && <p role={notice.error?"alert":"status"} data-ai-feedback className={notice.error?"text-[#E5484D]":"text-[#2F9E63]"}>{notice.text}</p>}
    </div>
    <p className="text-[var(--muted-foreground)]">复盘只读本次任务范围内的历史资料，不自动同步、写入日记、运行命令或修改系统代理。</p>
  </section>;
}
