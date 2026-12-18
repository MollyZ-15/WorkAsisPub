"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { Sparkles } from "lucide-react";
import DshPanel from "@/components/ai/DshPanel";
import type { AIRuntimeState } from "@/lib/agent/ai-runtime";
import { modeFromPathname } from "@/lib/mode";

interface AiConfig {
  enabled: boolean;
  proxyOrigin: string;
  ready: boolean;
  aiSetup?: { ready: boolean; error: string | null; root: string; generation: string };
  runtime?: AIRuntimeState;
}

const fetcher = async (url: string): Promise<AiConfig> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as AiConfig;
};

/**
 * AI 入口:悬浮按钮唤起 dsh 官方 UI 浮窗。
 * 全局开关关闭时不渲染(手动功能与数据不受影响,
 * 设置中心仍可进入原生设置/连接测试)。
 * 点击时经 POST /api/ai/start 按需拉起本机 dsh(开发环境),
 * 启动期间浮窗显示加载态,轮询 config 直到 3082 就绪再挂 iframe。
 */
export default function ChatFab({ initialEnabled = false }: { initialEnabled?: boolean }) {
  // 浮窗里新开的会话属于当前模式:归属由发起入口决定。
  const mode = modeFromPathname(usePathname());
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  // 空闲时收拢成角落小圆点,避免遮挡下方内容;hover/点击即展开,面板打开期间保持展开。
  const [collapsed, setCollapsed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const { data, mutate } = useSWR<AiConfig>("/api/ai/config", fetcher, {
    refreshInterval: 15000,
    revalidateOnFocus: true,
  });
  const ready = data?.ready === true;

  useEffect(() => {
    if (!open || ready) return;
    const timer = setInterval(() => void mutate(), 1500);
    return () => clearInterval(timer);
  }, [open, ready, mutate]);

  if (!(data?.enabled ?? initialEnabled)) return null;

  const handleOpen = () => {
    setHasOpened(true);
    setOpen(true);
    void fetch("/api/ai/start", { method: "POST" }).then(() => mutate());
  };

  const handleRetry = async () => {
    await fetch("/api/ai/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ retry: true }),
    });
    await mutate();
  };

  return (
    <>
      {/* 常驻角落小圆点:不遮挡下方内容,点击直接唤起面板。 */}
      <button
        type="button"
        aria-label="打开 AI"
        onClick={handleOpen}
        className="fixed right-3 bottom-[calc(84px+env(safe-area-inset-bottom))] z-40 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-[var(--primary)] text-white opacity-50 shadow-[0_8px_24px_rgba(140,124,240,0.4)] transition-opacity duration-200 hover:opacity-100 md:right-4 md:bottom-4"
      >
        <Sparkles size={14} />
      </button>
      {hasOpened && (
        data?.aiSetup?.ready === false ? (
          <div hidden={!open} role="alert" className="fixed right-6 bottom-40 z-50 max-w-sm rounded-xl border border-[var(--border)] bg-[var(--background)] p-4 text-sm">
            当前目录 AI 已暂停：{data?.aiSetup.error}。请在设置中修复并重新保存数据位置，手动功能仍可使用。
            <button className="mt-2 block underline" onClick={() => setOpen(false)}>关闭</button>
          </div>
        ) : <DshPanel key={`${data?.aiSetup?.root}:${data?.aiSetup?.generation}`} open={open} ready={ready} mode={mode} runtime={data?.runtime} onClose={() => setOpen(false)} onRetry={() => void handleRetry()} />
      )}
    </>
  );
}
