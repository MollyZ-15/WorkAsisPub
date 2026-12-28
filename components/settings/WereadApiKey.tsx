"use client";

import { useEffect, useState } from "react";
import type { ApiKeyStatus, DiagnosticResult } from "@/lib/weread/diagnostics";

const ENDPOINT = "/api/settings/integrations/weread/api-key";
const AUTHORIZATION_URL = "https://weread.qq.com/r/weread-skills";
const LABELS = {
  ok: "成功", auth: "认证被拒绝（未确认过期）", permission: "访问被拒绝（权限原因未确认）",
  service: "服务错误（非已确认认证失败）", network: "网络失败", timeout: "请求超时",
  response: "响应结构异常", upgrade: "需升级接口版本，已暂停",
};
const time = (value: string | null) => value ? new Date(value).toLocaleString("zh-CN") : "暂无";

export default function WereadApiKey({ onBusyChange, onChange }: {
  onBusyChange?: (busy: boolean) => void;
  onChange?: () => Promise<unknown>;
}) {
  const [connection, setConnection] = useState<ApiKeyStatus | null>(null);
  const [attempt, setAttempt] = useState<DiagnosticResult | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(false);
  const [authNotice, setAuthNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetch(ENDPOINT, { cache: "no-store", signal: controller.signal }).then(async (res) => {
      if (!res.ok) throw new Error();
      setConnection(await res.json());
    }).catch(() => { if (!controller.signal.aborted) setNotice("连接状态读取失败，请刷新重试。"); });
    return () => controller.abort();
  }, []);

  async function run(useSaved: boolean) {
    if (busy) return;
    setBusy(true); onBusyChange?.(true); setNotice("");
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(useSaved ? {} : { key: key.trim() }),
        signal: AbortSignal.timeout(55_000),
      });
      const data = await res.json();
      if (!res.ok) { setNotice(data.error ?? "诊断失败，请稍后重试。"); return; }
      setConnection(data.connection); setAttempt(data.attempt);
      setKey("");
      if (data.saved) setEditing(false);
      setNotice(data.saved ? "Key 已保存（不回显），可直接复测。" : "本次 Key 未通过验证，未保存；原有 Key（如有）保持不变。");
      try { await onChange?.(); }
      catch { setNotice("检测已完成，但设置页状态刷新失败，请刷新页面确认。"); }
    } catch { setNotice("请求未完成，保存状态未知；请刷新查看后重试。网络错误不代表 Key 失效。"); }
    finally { setBusy(false); onBusyChange?.(false); }
  }
  const result = attempt ?? connection?.latest;
  const button = "rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-40";
  return (
    <section className="space-y-3 border-b border-[var(--border)] pb-4 text-xs">
      <h3 className="font-semibold">官方 API Key · 验证与同步授权</h3>
      <details className="space-y-2 break-words">
      <summary className="cursor-pointer py-2 text-[var(--primary)]">如何获取 API Key？</summary>
      <ol className="list-decimal space-y-1 pl-5 text-[var(--muted-foreground)]">
        <li>
          <a data-weread-auth-link className="text-[var(--primary)] underline" href={AUTHORIZATION_URL} target="_blank" rel="noopener noreferrer"
            onClick={() => setAuthNotice("已请求系统浏览器打开微信读书官方页面。如未打开，可复制下方链接手动访问。")}>打开微信读书官方授权页面</a>，登录你的微信读书账号。
          <p className="mt-1">也可复制下面的官方链接，在系统浏览器打开：</p>
          <input aria-label="微信读书官方授权链接" data-weread-auth-url value={AUTHORIZATION_URL} readOnly onFocus={event=>event.target.select()} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-transparent px-2 py-2" />
          {authNotice && <p role="status" data-weread-auth-feedback className="mt-1">{authNotice}</p>}
        </li>
        <li>在官方页面按提示授权并获取 API Key，复制完整 Key。</li>
        <li>回到这里粘贴，点击「验证并保存」。无需配置环境变量。</li>
      </ol>
      <p className="text-[var(--muted-foreground)]">验证仅读取书架和抽样笔记，不导入书籍、不写作品文件。保存后可在图书馆主动选择「从微信读书导入」；不会因为点击授权页或保存 Key 而自动导入任何资料。</p>
      </details>
      {(!connection?.configured || editing) && <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void run(false); }}>
        <label className="min-w-0 basis-full sm:flex-1">
          <span className="sr-only">微信读书 API Key</span>
          <input type="password" disabled={busy} autoComplete="off" spellCheck={false} maxLength={1024} value={key} onChange={(event) => setKey(event.target.value)} placeholder="粘贴 wrk- 开头的 API Key" className="w-full rounded-lg border border-[var(--border)] bg-transparent px-2.5 py-1.5" />
        </label>
        <button className={button} disabled={busy || !key.trim()} type="submit">{busy ? "诊断中…" : "验证并保存"}</button>
        {editing && <button className={button} disabled={busy} type="button" onClick={() => { setEditing(false); setKey(""); }}>取消更换</button>}
      </form>}
      <div className="flex flex-wrap gap-2">
        {connection?.configured && !editing && <button className={button} disabled={busy} type="button" onClick={() => setEditing(true)}>更换 Key</button>}
        <button className={button} disabled={busy || !connection?.configured} type="button" onClick={() => void run(true)}>检测连接</button>
      </div>
      <div aria-live="polite" className="space-y-2">
        <p>{connection ? (connection.configured ? "API Key：已保存（不回显）" : "API Key：未保存") : "正在读取 API Key 状态…"}</p>
        {notice && <p>{notice}</p>}
        {result && <p className={result.success ? "text-[#2F9E63]" : "text-[#E5484D]"}>{result.success ? "最近检测通过" : "最近检测存在失败或未完成项，请查看详情"}</p>}
      </div>
      <details className="space-y-2 break-words">
      <summary className="cursor-pointer py-2 text-[var(--muted-foreground)]">查看检测详情</summary>
        {connection?.configured && <div className="space-y-1 text-[var(--muted-foreground)]">
          <p>当前 Key 保存：{time(connection.savedAt)}；首次验证：{time(connection.firstVerifiedAt)}</p>
          <p>最近诊断成功：{time(connection.lastSuccessAt)}；最近诊断失败：{time(connection.lastFailureAt)}</p>
        </div>}
        {result && <div className="space-y-2 rounded-lg border border-[var(--border)] p-3">
          <p>本次诊断：{time(result.at)} · {result.success ? "已完成" : "存在失败或未完成项"}</p>
          <p>认证：{result.auth === "verified" ? "本次有只读接口验证通过" : result.auth === "rejected" ? "服务端拒绝认证" : "未能确认"}；抽样 {result.sampledBooks} 本书。</p>
          {result.checks.map((check) => <div key={check.name} className="space-y-1 break-words">
            <p className="font-semibold">{check.name}：{LABELS[check.state]}</p>
            {check.state === "ok" && <>
              {Object.entries(check.counts).map(([label, count]) => <p key={label}>{label}：{count}{count === 0 ? "（本次返回为空，非接口失败）" : ""}</p>)}
              <p>实际返回字段：{check.fields.join("、") || "未观察到目标字段（不等于接口不支持）"}</p>
              {check.name.includes("首页") && <p>分页：{check.hasMore === true ? "还有更多，未继续翻页" : check.hasMore === false ? "服务端表示本页后无更多" : "未返回明确分页标志，完整性未知"}</p>}
            </>}
          </div>)}
        </div>}
      <p className="text-[var(--muted-foreground)]">范围：最多顺序 6 次请求、抽样 1 本书；笔记本与个人点评仅首页 20 条，不遍历分页。划线接口文档未提供分页参数，仅统计本次返回；不代表全账号完整笔记。笔记总数含划线、想法/点评和书签，书签内容不在本次诊断范围。未执行项不算已验证。</p>
      <p className="text-[var(--muted-foreground)]">文档版本 1.0.4 的支持范围不等于当前账号已验证。一次成功不能证明长期有效；可隔天直接复测同一 Key，对照以上时间。更换并保存新 Key 会重新记录时间。</p>
      </details>
    </section>
  );
}
