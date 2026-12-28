"use client";

import { useState } from "react";
import useSWR from "swr";
import type { AIRuntimeState } from "@/lib/agent/ai-runtime";

interface AiState {
  enabled: boolean;
  desktopSdk?: {configured:boolean;model:string;secureStorage:boolean;remembered:boolean;unreadable:boolean};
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
  const body = (await res.json()) as T;
  return body;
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
  const { data, mutate } = useSWR<AiState>("/api/settings/ai", jsonFetcher);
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

  if (data?.desktopSdk) return <DesktopSDKCard state={data} refresh={mutate} />;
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

function DesktopSDKCard({state,refresh}:{state:AiState;refresh:()=>Promise<unknown>}) {
  const [key,setKey]=useState("");
  const [model,setModel]=useState(state.desktopSdk?.model ?? "deepseek-flash");
  const [remember,setRemember]=useState(state.desktopSdk?.remembered??false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  async function send(body:Record<string,unknown>) {
    setBusy(true);setMessage("");
    try {
      const response=await fetch("/api/settings/ai",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      if(!response.ok) throw new Error((await response.json()).error ?? "操作失败");
      setKey("");await refresh();setMessage("已保存");
    }catch(e){setMessage(e instanceof Error ? e.message : "操作失败");}
    finally{setBusy(false);}
  }
  async function test(){
    setBusy(true);setMessage("");
    try {
      const r=await fetch("/api/ai/health");
      const data=await r.json();
      setMessage(data.ok?"真实模型试运行通过":data.failures?.join("；")??"模型连接失败");
    }catch{setMessage("模型连接失败");}finally{setBusy(false);}
  }
  return <section className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-4 space-y-3">
    <h2 className="text-[15px] font-bold">桌面 AI（DSH SDK）</h2>
    <p className="text-sm text-[var(--muted-foreground)]">无需 DSH 网页或本地端口。默认关闭；启用后，鼓励和复盘会向 DeepSeek 官方模型发送相应任务的资料。请仅使用公司允许的模型和数据。未接入时，手动功能照常可用。</p>
    <p className="text-sm">凭据：{state.desktopSdk?.configured ? "已配置" : "未配置"}{state.desktopSdk?.remembered?"（本机加密记住）":""}；AI：{state.enabled ? "已开启" : "已关闭"}</p>
    <label className="block text-sm">模型 <select className="border rounded p-1" value={model} onChange={e=>setModel(e.target.value)}><option value="deepseek-flash">DeepSeek Flash</option><option value="deepseek-v4-pro">DeepSeek V4 Pro</option></select></label>
    <label className="block text-sm">API Key（默认只用于当前软件进程）<input type="password" autoComplete="off" className="w-full border rounded p-2" value={key} onChange={e=>setKey(e.target.value)} placeholder="也可通过 WorkAsis 专用启动环境变量配置" /></label>
    {state.desktopSdk?.secureStorage && <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)} />记住本机凭据（操作系统加密）</label>}
    {state.desktopSdk?.unreadable && <p role="alert" className="text-sm">原加密凭据无法解密。请清除后重新配置。</p>}
    {!state.desktopSdk?.secureStorage && <p className="text-xs text-[var(--muted-foreground)]">当前系统加密存储不可用，凭据只保留在当前软件进程。</p>}
    <div className="flex flex-wrap gap-2 text-sm">
      <button disabled={busy||!key.trim()} className="border rounded px-3 py-2" onClick={()=>void send({sdkConfiguration:true,key,model,remember})}>配置凭据</button>
      <button disabled={busy} className="border rounded px-3 py-2" onClick={()=>{setRemember(false);void send({sdkConfiguration:true,key:"",model,remember:false});}}>清除凭据</button>
      <button disabled={busy||(!state.enabled&&!state.desktopSdk?.configured)} className="border rounded px-3 py-2" onClick={()=>void send({enabled:!state.enabled})}>{state.enabled?"关闭 AI":"开启 AI（允许发送任务资料）"}</button>
      <button disabled={busy||!state.enabled||!state.desktopSdk?.configured} className="border rounded px-3 py-2" onClick={()=>void test()}>连接测试（仅发送测试词）</button>
    </div>
    {message && <p role="status" className="text-sm">{message}</p>}
    <p className="text-xs text-[var(--muted-foreground)]">复盘仅允许查询该任务范围内的只读历史快照。不会自动同步、写入日记、运行命令或修改系统代理。</p>
  </section>;
}
