"use client";

import { useRef, useState } from "react";
import useSWR from "swr";

const fetcher = async (url: string): Promise<{ name: string }> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as { name: string };
};

/** 个人资料卡:首页问候语称呼,保存后立即生效。 */
export default function ProfileCard() {
  const { data, error: loadError, isLoading, mutate } = useSWR("/api/settings/profile", fetcher);
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const pending = useRef(false);

  const current = data?.name ?? "";
  const input = value ?? current;

  const save = async () => {
    if (pending.current || input.trim() === current) return;
    pending.current = true;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/settings/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: input }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || typeof body?.name !== "string") throw new Error(body?.error ?? "称呼保存失败，请重试。");
      await mutate({ name: body.name }, { revalidate: false });
      setValue(null);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error && err.name !== "TypeError" ? err.message : "称呼保存失败，请重试。");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
      <h2 className="text-[15px] font-bold">个人资料</h2>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
        首页问候语里的称呼,留空则只显示「下午好」
      </p>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          value={input}
          aria-label="你的称呼"
          readOnly={saving}
          onChange={(e) => { setValue(e.target.value); setSaved(false); }}
          placeholder="你的称呼"
          maxLength={32}
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-transparent px-2.5 py-1.5 text-xs"
        />
        <button
          type="submit"
          disabled={saving || isLoading || input.trim() === current}
          className="shrink-0 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
        >
          {saving ? "保存中…" : "保存"}
        </button>
      </form>
      {error !== null && (
        <p className="mt-2 text-xs text-[#E5484D]" role="alert">
          {error}
        </p>
      )}
      {!error && loadError && <p role="alert" className="mt-2 text-xs text-red-600">称呼加载失败。<button type="button" className="ml-2 underline" onClick={() => void mutate()}>重试</button></p>}
      {saved && <p role="status" className="mt-2 text-xs text-[var(--muted-foreground)]">已保存</p>}
    </section>
  );
}
