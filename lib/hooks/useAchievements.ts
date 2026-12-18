"use client";

import useSWR, { useSWRConfig } from "swr";
import type { ImageInput, TextImageColor } from "@/lib/achievements/image";
import type { WallFilter, WallItem } from "@/lib/achievements/view";
import type { Domain } from "@/lib/mode";

export type { WallItem };

export function useAchievementDefaultColor() {
  return useSWR<{ nextColor: TextImageColor }>(
    "/api/achievements?preview=true",
    async (url: string) => {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`请求失败: ${res.status}`);
      return res.json();
    },
    { revalidateOnMount: true },
  );
}

interface WallResponse {
  items: WallItem[];
  /** 只因归属不同而未显示的条数(见 lib/achievements/view.ts)。 */
  hiddenByDomain?: number;
}

/** 手动添加成就的载荷(title 必填,date 缺省为今天)。 */
export interface AchievementPayload {
  image?: ImageInput;
  title: string;
  date?: string;
  note?: string;
  goal?: string;
  habit?: string;
}

const fetcher = async (url: string): Promise<WallResponse> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as WallResponse;
};

/**
 * 成就墙列表(时间范围+类型+归属筛选)。add 成功后 revalidate 当前筛选视图。
 *
 * `entryDomain` 是**发起添加的那个模式的归属**——新条目的 domain 由它决定,
 * 与当前是否开着「全部显示」无关:归属看入口,不看此刻的视图。
 */
export function useAchievements(filter: WallFilter | null, entryDomain: Domain = "life") {
  const { mutate: globalMutate } = useSWRConfig();
  const params = new URLSearchParams();
  if (filter?.from !== undefined) params.set("from", filter.from);
  if (filter?.to !== undefined) params.set("to", filter.to);
  if (filter?.type !== undefined) params.set("type", filter.type);
  if (filter?.domain !== undefined) params.set("domain", filter.domain);
  const qs = params.toString();
  const key = `/api/achievements${qs === "" ? "" : `?${qs}`}`;

  // 保留上一份数据:切换「全部显示」时两个 key 各自缓存,不保留的话
  // 每次切换都会先闪一次「加载中…」。
  const { data, error, isLoading, mutate } = useSWR<WallResponse>(filter && key, fetcher, {
    keepPreviousData: true,
  });

  const add = async (payload: AchievementPayload) => {
    const res = await fetch("/api/achievements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...payload, domain: entryDomain }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      throw new Error(body?.error ?? `保存失败: ${res.status}`);
    }
    await mutate();
    await globalMutate(
      (key) =>
        typeof key === "string" &&
        (key === "/api/achievements" || key.startsWith("/api/achievements?")),
    );
  };

  return {
    items: data?.items ?? [],
    hiddenByDomain: data?.hiddenByDomain ?? 0,
    error,
    isLoading,
    add,
    refresh: mutate,
  };
}
