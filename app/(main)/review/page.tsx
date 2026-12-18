import dayjs from "dayjs";
import { reviewKindOf, reviewWeekId } from "@/lib/review/period";
import Timeline from "@/components/timeline/Timeline";

// 复盘状态/模板都是请求时数据
export const dynamic = "force-dynamic";

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const { id } = await searchParams;
  const today = dayjs().format("YYYY-MM-DD");
  const valid =
    typeof id === "string" && reviewKindOf(id) !== null
      ? id
      : reviewWeekId(today);
  return (
    <Timeline
      key={valid}
      initialId={valid}
      initialDate={today}
    />
  );
}
