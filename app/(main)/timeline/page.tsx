import dayjs from "dayjs";
import Timeline from "@/components/timeline/Timeline";
import { isValidDate } from "@/lib/habits/view";
import { reviewKindOf } from "@/lib/review/period";

export const dynamic = "force-dynamic";

export default async function TimelinePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; id?: string; note?: string; edit?: string }>;
}) {
  const { date, id, note, edit } = await searchParams;
  const selected =
    typeof date === "string" && isValidDate(date)
      ? date
      : dayjs().format("YYYY-MM-DD");
  const reviewId =
    typeof id === "string" && reviewKindOf(id) !== null
      ? id
      : undefined;
  const musingRel =
    typeof note === "string" && /^Personal\/Notes(\/[^/]+)+\.md$/.test(note)
      ? note
      : undefined;
  return (
    <Timeline
      key={`${musingRel ?? reviewId ?? selected}:${edit === "1"}`}
      initialDate={selected}
      initialId={reviewId}
      initialNote={musingRel}
      initialEdit={edit === "1"}
    />
  );
}
