import dayjs from "dayjs";
import Timeline from "@/components/timeline/Timeline";
import { isValidDate } from "@/lib/habits/view";

export default async function DiaryPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; edit?: string }>;
}) {
  const { date, edit } = await searchParams;
  const selected =
    typeof date === "string" && isValidDate(date)
      ? date
      : dayjs().format("YYYY-MM-DD");
  return <Timeline key={`${selected}:${edit === "1"}`} initialDate={selected} initialEdit={edit === "1"} />;
}
