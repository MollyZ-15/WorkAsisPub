"use client";

import useSWR, { useSWRConfig } from "swr";
import type { WereadState } from "@/lib/weread/sync";

export type { WereadState };

const fetcher = async (url: string): Promise<WereadState> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as WereadState;
};

/** 微信读书同步状态灯。syncNow = 强制拉一次(POST)。 */
export function useWereadStatus() {
  const { mutate: invalidate } = useSWRConfig();
  const { data, error, isLoading, mutate } = useSWR<WereadState>(
    "/api/weread",
    fetcher,
    { refreshInterval: 30_000 }
  );

  const syncNow = async () => {
    const res = await fetch("/api/weread", { method: "POST" });
    const body = (await res.json().catch(() => null)) as (WereadState & { error?: string }) | null;
    if (!res.ok || body === null) {
      await mutate();
      throw new Error(body?.error ?? body?.message ?? "同步失败，请稍后重试。");
    }
    if (res.ok && body !== null) await mutate(body, { revalidate: false });
    else await mutate();
    await invalidate((key) => typeof key === "string" && (key.startsWith("/api/library") || key === "/api/weread/import" || key === "/api/settings/integrations"));
  };

  return { status: data, error, isLoading, syncNow };
}
