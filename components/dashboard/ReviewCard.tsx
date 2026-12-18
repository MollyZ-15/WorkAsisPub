import Link from "next/link";
import { Sparkles } from "lucide-react";
import { VaultStore } from "@/lib/vault/store";
import { reviewStatus, type ReviewStatus } from "@/lib/review/generate";
import Card from "@/components/ui/Card";
import { modePath, type Domain } from "@/lib/mode";

const STATUS_TEXT: Record<ReviewStatus, string> = {
  none: "未开始",
  draft: "✦ AI 初稿待确认",
  confirmed: "已完成",
};

/** 仪表盘「本周复盘」状态卡:三态展示,点击进复盘页。 */
export default async function ReviewCard({
  store,
  appDb,
  weekId,
  domain = "life",
}: {
  store: VaultStore;
  appDb: string;
  weekId: string;
  domain?: Domain;
}) {
  const status = await reviewStatus(store, appDb, weekId, domain);
  return (
    <Card title="本周复盘" right={weekId}>
      <Link
        href={`${modePath(domain, "/timeline")}?id=${weekId}`}
        className="flex items-center gap-2.5 rounded-[12px] bg-[var(--muted)] px-3.5 py-3 transition-opacity hover:opacity-80"
      >
        <Sparkles
          size={16}
          className={
            status === "confirmed"
              ? "text-green-600"
              : status === "draft"
                ? "text-amber-500"
                : "text-[var(--muted-foreground)]"
          }
        />
        <span className="text-[13.5px] font-semibold">{STATUS_TEXT[status]}</span>
        <span className="ml-auto text-[11px] text-[var(--muted-foreground)]">
          {status === "draft"
            ? "去看看,改完确认"
            : status === "confirmed"
              ? "查看复盘"
              : "到点自动生成,也可手动生成"}
        </span>
      </Link>
    </Card>
  );
}
