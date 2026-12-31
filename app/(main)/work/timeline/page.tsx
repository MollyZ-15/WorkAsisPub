import dayjs from "dayjs";
import Timeline from "@/components/timeline/Timeline";
import { isValidDate } from "@/lib/habits/view";
import { reviewKindOf } from "@/lib/review/period";

export const dynamic = "force-dynamic";

// 与生活时光轴同一组件;work 域组件内自取——只出复盘,不出日记(work-life-parity D3)
export default async function WorkTimelinePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; id?: string; edit?: string; writing?: string }>;
}) {
  const { date, id, edit, writing } = await searchParams;
  const selected =
    typeof date === "string" && isValidDate(date)
      ? date
      : dayjs().format("YYYY-MM-DD");
  const reviewId =
    typeof id === "string" && reviewKindOf(id) !== null
      ? id
      : undefined;
  return (
    <Timeline
      key={`${reviewId ?? selected}:${edit === "1"}:${writing ?? ""}`}
      initialDate={selected}
      initialId={reviewId}
      initialWriting={writing==="performance" || writing==="award" ? writing : undefined}
      initialEdit={edit === "1"}
    />
  );
}
