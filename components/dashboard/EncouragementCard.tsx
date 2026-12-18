import { Sparkles } from "lucide-react";
import { habitsView } from "@/lib/habits/view";
import type { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "@/lib/vault/daily";
import EncouragementSwap from "./EncouragementSwap";

/**
 * 今日鼓励:兜底只回应已记录的小记或已完成行动；无素材时简单陪伴，不催打卡。
 * aiOn(设置中心开启 AI 且后端为真实实现)时首屏先展示兜底,
 * 客户端流式拉取 /api/encouragement 逐字渲染 AI 文案(lib/agent/encouragement.ts
 * 按数据指纹懒生成);模板仅作生成失败时的兜底。
 */
export default async function EncouragementCard({
  store,
  db,
  today,
  aiOn = false,
}: {
  store: VaultStore;
  db: string;
  today: string;
  /** AI 鼓励激活态(开关开启+真实后端)，客户端生成后替换兜底。 */
  aiOn?: boolean;
}) {
  const [habits, day] = await Promise.all([
    habitsView(store, db, today),
    new DailyNotes(store).readDay(today),
  ]);

  const completed = habits.filter((h) => h.doneToday);
  const text = day.notes.trim()
    ? "今天的小记已记录，开心的事和想吐槽的事，都可以留在这里。"
    : completed.length > 0
      ? `今天已经做了${completed.slice(0, 2).map((h) => h.name).join("、")}，这份时间是实实在在留给自己的。`
      : "今天按自己的节奏来，也给喜欢的小事留一点位置。";

  return (
    <section className="flex items-start gap-3.5 rounded-[18px] bg-gradient-to-r from-[var(--violet-soft)] to-[var(--violet-faint)] px-[18px] py-4 shadow-[0_4px_20px_rgba(140,124,240,0.06)] md:col-span-2">
      <div className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-[11px] bg-[var(--primary)] text-white">
        <Sparkles size={15} />
      </div>
      <div>
        <p className="mb-0.5 text-[11px] font-bold text-[var(--primary-strong)]">
          今日鼓励
        </p>
        <EncouragementSwap fallback={text} aiOn={aiOn} />
      </div>
    </section>
  );
}
