"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import dayjs from "dayjs";
import clsx from "clsx";
import { PenLine } from "lucide-react";
import Card from "@/components/ui/Card";
import ReviewMarkdown from "@/components/review/ReviewMarkdown";
import { onlyAutomaticNotes } from "@/lib/diary/notes";

interface NotesResponse {
  date: string;
  notes: string;
}

const fetcher = async (url: string): Promise<NotesResponse> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as NotesResponse;
};

/** 生活小记预览，完整阅读和编辑在日记页面进行。只写了自动记录的日子按空处理。 */
export default function NoteCard({ today }: { today: string }) {
  const yesterday = dayjs(today).subtract(1, "day").format("YYYY-MM-DD");
  const [date, setDate] = useState(today);
  const { data, error } = useSWR<NotesResponse>(`/api/notes?date=${date}`, fetcher);

  const dateToggle = (
    <span className="flex gap-1 rounded-full bg-[var(--muted)] p-0.5 text-[11px] font-semibold">
      {[
        [today, "今天"],
        [yesterday, "昨天"],
      ].map(([d, label]) => (
        <button
          key={d}
          type="button"
          onClick={() => setDate(d)}
          className={clsx(
            "rounded-full px-2.5 py-0.5",
            date === d
              ? "bg-[var(--card)] text-[var(--primary-strong)] shadow-sm"
              : "text-[var(--muted-foreground)]",
          )}
        >
          {label}
        </button>
      ))}
    </span>
  );

  return (
    <Card title="生活小记" right={dateToggle}>
      <div className="relative max-h-[140px] overflow-hidden">
        {error ? (
          <p role="alert" className="text-xs text-red-600">
            小记加载失败，请刷新重试。
          </p>
        ) : data?.notes.trim() && !onlyAutomaticNotes(data.notes) ? (
          <>
            <ReviewMarkdown content={data.notes} diaryDate={date} />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[var(--card)] to-transparent"
            />
          </>
        ) : (
          <p className="text-[13.5px] text-[var(--muted-foreground)]">
            {data ? "还没有小记，点击编辑小记开始记录。" : "加载中…"}
          </p>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <Link
          href={`/timeline?date=${date}&edit=1`}
          className="flex items-center gap-1 text-[11px] text-[var(--primary-strong)]"
        >
          <PenLine size={12} /> 编辑小记
        </Link>
        <Link
          href={`/timeline?date=${date}`}
          className="inline-block text-xs font-semibold text-[var(--primary-strong)]"
        >
          按日期翻阅日记 →
        </Link>
      </div>
    </Card>
  );
}
