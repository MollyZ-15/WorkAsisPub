"use client";

import Link from "next/link";

import { useIntegrations } from "@/lib/hooks/useIntegrations";
import ModeCard from "@/components/settings/ModeCard";
import ProfileCard from "@/components/settings/ProfileCard";
import AccountCard from "@/components/settings/AccountCard";
import AiCard from "@/components/settings/AiCard";
import VaultCard from "@/components/settings/VaultCard";
import WereadCard from "@/components/settings/WereadCard";
import XunjiCard from "@/components/settings/XunjiCard";
import BbdcCard from "@/components/settings/BbdcCard";
import CaldavCard from "@/components/settings/CaldavCard";

/**
 * 设置中心:外部数据源卡片(状态灯 + 凭据录入,改动立即生效)。
 *
 * 正文只有这一份，两个地址共用：`/settings`（Life）与 `/work/settings`（Work）。
 * 地址必须各在自己域内——模式由 pathname 推导（lib/mode.ts），设置若只有一个
 * 生活域地址，从工作导航点进来就会把模式切回 Life，导航跟着换成生活那套。
 */
export default function SettingsCenter({ authEnabled }: { authEnabled: boolean }) {
  const { cards, isLoading, mutate } = useIntegrations();
  const refresh = async () => {
    await mutate();
  };

  // 模式卡不依赖数据源清单,所以不进这个等待分支——窄屏下它是切模式的唯一入口,
  // 不能因为一次没回来的集成请求就够不到。
  const ready = !isLoading && cards !== undefined;
  const bySource = new Map((cards ?? []).map((c) => [c.source, c]));

  return (
    <div className="w-full">
      <h1 className="mb-1 text-[22px] font-extrabold">设置</h1>
      <p className="mb-5 text-xs text-[var(--muted-foreground)]">
         本地与外部数据源在这里管理。凭据立即生效，无需重启；密钥只显示掩码。
      </p>
      <div className="grid items-start gap-3 xl:grid-cols-2 [&>*]:min-w-0">
        <ModeCard />
        {/* 自给自足(各自拉自己的数据)的卡不进 ready 分支——慢网络下 integrations
            请求超时(15s abort)时,退出登录这类关键入口也必须够得到 */}
        <ProfileCard />
        {authEnabled ? <AccountCard /> : null}
        <AiCard />
        {authEnabled ? <Link href="/oauth/manage" className="block rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] p-4 text-sm">外部 AI 连接 · Codex / ChatGPT（MCP）</Link> : null}
        <VaultCard />
        {ready ? (
          <>
            <WereadCard card={bySource.get("weread")!} refresh={refresh} />
            <XunjiCard card={bySource.get("xunji")!} refresh={refresh} />
            <BbdcCard card={bySource.get("bbdc")!} refresh={refresh} />
            <CaldavCard card={bySource.get("calendar")!} refresh={refresh} />
          </>
        ) : null}
      </div>
    </div>
  );
}
