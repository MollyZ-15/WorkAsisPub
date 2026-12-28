"use client";

import { useEffect, useRef, useState } from "react";
import { useSWRConfig } from "swr";
import { useRouter } from "next/navigation";
import type { IntegrationCard } from "@/lib/hooks/useIntegrations";
import type { CaldavService } from "@/lib/caldav/service";
import CardShell from "./CardShell";

type Status = ReturnType<CaldavService["status"]>;
type Collection = NonNullable<Status["collections"]>[number];

const button = "min-h-10 rounded-lg border border-[var(--border)] px-3 py-2 text-xs disabled:opacity-40";
const field = "w-full min-w-0 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2";

/** 弹窗起步步骤:无凭据先填表单,已有凭据直接进入检测/勾选。 */
export function dialogStep(status: { configured: boolean }): "credentials" | "collections" {
  return status.configured ? "collections" : "credentials";
}

export default function CaldavCard({ card, refresh, desktop=false }: { card: IntegrationCard; refresh: () => Promise<unknown>; desktop?:boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <CardShell
      card={card}
      action={
        <button className={button} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {card.configured ? "管理" : "连接"}
        </button>
      }
    >
      {open && <CaldavDialog close={() => setOpen(false)} refresh={refresh} desktop={desktop}/>}
    </CardShell>
  );
}

function CaldavDialog({ close, refresh, desktop=false }: { close: () => void; refresh: () => Promise<unknown>; desktop?:boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ username: "", appPassword: "" });
  const [editing, setEditing] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const { mutate } = useSWRConfig();
  const router = useRouter();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const controller = new AbortController();
    void fetch("/api/caldav", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data: Status = await res.json();
        setStatus(data);
        setChecked(new Set(data.selected));
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotice("状态加载失败,请关闭后重试。");
      });
    return () => {
      controller.abort();
      element?.close();
      document.body.style.overflow = overflow;
    };
  }, []);

  async function run(action: string, extra: Record<string, unknown> = {}) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/caldav", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? data.message ?? "操作失败,请重试。");
      } else {
        if (action === "configure") {
          setForm({ username: "", appPassword: "" });
          setEditing(false);
          setNotice("凭据已保存,请检测连接。");
        } else if (action === "diagnose") {
          const collections: Collection[] = (data.collections ?? []).filter((c: Collection) => c.kind === "event");
          setChecked((prev) => (prev.size ? prev : new Set(collections.map((c) => c.url))));
          setNotice("检测完成,请勾选要同步的日历。");
        } else if (action === "select") {
          setNotice("已保存勾选并完成首次同步。");
        } else {
          setNotice(data.message ?? "操作完成。");
        }
      }
      const latest = await fetch("/api/caldav", { cache: "no-store" });
      if (!latest.ok) throw new Error();
      setStatus(await latest.json());
      await refresh();
      if (["select", "sync", "disconnect", "unlinkItem"].includes(action)) {
        await mutate((key) => typeof key === "string" && /^\/api\/(taskbook|goals|dashboard|review)/.test(key));
        router.refresh();
      }
    } catch {
      setNotice("请求或刷新未完成,保存状态未知;请重新打开查看后重试。");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const toggle = (url: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });

  const collections = status?.collections?.filter((c) => c.kind === "event") ?? [];
  return (
    <dialog
      ref={dialog}
      aria-labelledby="caldav-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!writing.current) close();
      }}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%_-_1rem)] max-w-lg overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--background)] p-0 text-[var(--foreground)] shadow-xl backdrop:bg-black/30"
    >
      <div className="sticky top-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--background)] px-5 py-3">
        <h2 id="caldav-title" className="font-bold">
          苹果日历配置
        </h2>
        <button autoFocus className={button} disabled={busy} onClick={close}>
          关闭
        </button>
      </div>
      <div className="space-y-4 p-5 text-xs">
        <div className="rounded-lg bg-[var(--muted)] p-3"><h3 className="font-semibold">三步完成配置</h3><ol className="mt-2 list-decimal space-y-1 pl-5"><li>在 Apple ID 账户页生成 App 专用密码，填写邮箱和专用密码。</li><li>保存凭据，再检测连接。</li><li>选择需要关联的日历，确认并同步。</li></ol><p className="mt-2">这是双向同步，仅勾选的日历参与；不接入 Apple 提醒事项，已有本地事项和远端提醒均保留。</p></div>
        <p>连接信息:{status?.configured ? "已保存(不回显)" : "未保存"}</p>
        <fieldset disabled={busy || !status} className="space-y-3">
          {(!status?.configured || editing) && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                void run("configure", form);
              }}
            >
              <label className="block">
                iCloud 邮箱(Apple ID)
                <input
                  className={field}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                  value={form.username}
                  onChange={(event) => setForm({ ...form, username: event.target.value })}
                />
              </label>
              <label className="block">
                App 专用密码
                <input
                  type="password"
                  className={field}
                  autoComplete="off"
                  maxLength={200}
                  value={form.appPassword}
                  onChange={(event) => setForm({ ...form, appPassword: event.target.value })}
                />
              </label>
              <button className={button} disabled={!form.username.trim() || !form.appPassword.trim()}>
                保存凭据
              </button>
            </form>
          )}
          {status?.configured && (
            <div className="flex flex-wrap gap-2">
              <button
                className={button}
                onClick={() => {
                  setEditing(!editing);
                  setForm({ username: "", appPassword: "" });
                }}
              >
                更换凭据
              </button>
              <button className={button} onClick={() => void run("diagnose")}>
                检测连接
              </button>
              <button className={button} disabled={!status.selected.length || status.paused} onClick={() => void run("sync")}>
                手动同步
              </button>
              <button
                className={button}
                onClick={() => {
                  if (window.confirm("断开后停止同步,已同步事项保留为本地。确定断开?")) void run("disconnect");
                }}
              >
                断开连接
              </button>
            </div>
          )}
          {collections.length > 0 && (
            <section className="space-y-2 rounded-lg border border-[var(--border)] p-3">
              <p className="font-semibold">勾选要同步的日历</p>
              {collections.map((c) => (
                <label key={c.url} className="flex items-center gap-2">
                  <input type="checkbox" checked={checked.has(c.url)} onChange={() => toggle(c.url)} />
                  <span>{c.displayName}</span>
                  <span className="text-[var(--muted-foreground)]">日历</span>
                </label>
              ))}
              <button className={button} disabled={checked.size === 0} onClick={() => void run("select", { urls: [...checked] })}>
                确认并同步
              </button>
            </section>
          )}
        </fieldset>
        <div aria-live="polite" className="space-y-2">
          <p>{busy ? "正在处理,请勿关闭…" : notice}</p>
          <p>{status?.message}</p>
          <p>
            {desktop?"本地版仅手动同步；下次允许同步：":"后台每 30 分钟同步；下一次允许同步："}
            {status?.nextAttemptAt ? new Date(status.nextAttemptAt).toLocaleString("zh-CN") : "勾选后可同步"}
          </p>
          {status && status.log.length > 0 && (
            <details>
              <summary>同步日志</summary>
              <ul className="mt-1 space-y-1">
                {status.log.map((entry, i) => (
                  <li key={i}>{entry}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
    </dialog>
  );
}
