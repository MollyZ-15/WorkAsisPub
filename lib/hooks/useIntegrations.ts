"use client";

import useSWR from "swr";
import type { IntegrationCard } from "@/lib/settings/integrations";

export type { IntegrationCard };

const fetcher = async (url: string): Promise<{ integrations: IntegrationCard[] }> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as { integrations: IntegrationCard[] };
};

/** 设置中心:外部数据源卡片聚合 + 凭据写入/清除。 */
export function useIntegrations() {
  const { data, error, isLoading, mutate } = useSWR(
    "/api/settings/integrations",
    fetcher,
    { refreshInterval: 30_000 }
  );

  const save = async (source: string, patch: Record<string, unknown>) => {
    const res = await fetch(`/api/settings/integrations/${source}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error ?? `保存失败: ${res.status}`);
    }
    await mutate();
  };

  const clear = async (source: string) => {
    const res = await fetch(`/api/settings/integrations/${source}`, {
      method: "DELETE", signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`清除失败: ${res.status}`);
    await mutate();
  };

  return { cards: data?.integrations, error, isLoading, mutate, save, clear };
}
