"use client";

import { useCallback } from "react";
import useSWR from "swr";

/** GET /api/habits/photos 返回的单条照片记录。 */
export interface MediaItem {
  path: string;
  habit?: string;
  url: string;
}

interface PhotosResponse {
  date: string;
  media: MediaItem[];
}

const fetcher = async (url: string): Promise<PhotosResponse> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as PhotosResponse;
};

/**
 * 某日打卡照片（读当日笔记 media 区块）。upload 走 multipart 直传，
 * 成功后整体 revalidate（照片少且小，不做乐观更新）。
 */
export function useDayMedia(date: string) {
  const { data, error, mutate } = useSWR<PhotosResponse>(
    `/api/habits/photos?date=${date}`,
    fetcher
  );

  const upload = useCallback(
    async (habit: string, file: File) => {
      const form = new FormData();
      form.set("habit", habit);
      form.set("date", date);
      form.set("file", file);
      const res = await fetch("/api/habits/photos", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error ?? `上传失败: ${res.status}`);
      }
      await mutate();
    },
    [date, mutate]
  );

  return { media: data?.media ?? [], error, upload };
}
