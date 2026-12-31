"use client";

import { readStreamEvents, type StreamActivity } from "@/lib/agent/stream-events";
import { useRef } from "react";
import useSWR, { useSWRConfig } from "swr";
import type { Book, BookInput, BookPatch, BookStatus } from "@/lib/library/library";

export type { Book, BookPatch, BookStatus };

interface ListResponse {
  items: Book[];
}

export type AddBookPayload = Pick<BookInput, "title" | "status" | "goal" | "author" | "year" | "cover">;

const fetcher = async <T>(url: string): Promise<T> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as T;
};

async function fetchBook(url: string): Promise<Book | null> {
  const response = await fetch(url);
  if (response.status === 404) return null;
  if (!response.ok) throw await errorOf(response, "读取图书失败");
  return response.json();
}

async function errorOf(res: Response, fallback: string): Promise<Error> {
  const body = (await res.json().catch(() => null)) as {
    error?: string;
  } | null;
  return new Error(body?.error ?? `${fallback}: ${res.status}`);
}

/** 书单(海报墙)。add 成功后 revalidate。 */
export function useBooks() {
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(
    "/api/library",
    fetcher
  );

  const add = async (payload: AddBookPayload, onActivity?: (activity: StreamActivity) => void) => {
    const res = await fetch("/api/library", {
      method: "POST",
      headers: { "content-type": "application/json", ...(onActivity ? { accept: "text/event-stream" } : {}) },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await errorOf(res, "保存失败");
    if (res.headers.get("content-type")?.includes("text/event-stream")) {
      const terminal = await readStreamEvents(res, event => { if (event.type === "activity") onActivity?.(event.activity); });
      if (terminal.status !== "success") throw new Error(terminal.error ?? "未保存图书，请重试");
    }
    await mutate();
  };

  return { books: data?.items ?? [], error, isLoading, add, refresh: mutate };
}

/** 单本书(作品页)。update 局部更新/观后感保存后 revalidate。 */
export function useBook(title: string) {
  const key = `/api/library/${encodeURIComponent(title)}`;
  const { data, error, isLoading, mutate } = useSWR<Book | null>(key, fetchBook);
  const { mutate: mutateCache } = useSWRConfig();
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  const update = (patch: BookPatch & { review?: string }) => {
    const result = writes.current.catch(() => {}).then(async () => {
      const res = await fetch(key, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw await errorOf(res, "保存失败");
      const book = (await res.json()) as Book;
      await mutate(book, { revalidate: false });
      await mutateCache<ListResponse>("/api/library", current => current && ({
        items: current.items.map(item => item.rel === book.rel ? book : item),
      }), { revalidate: false });
      return book;
    });
    writes.current = result;
    return result;
  };

  return { book: data ?? null, error, isLoading, update, refresh: mutate };
}
