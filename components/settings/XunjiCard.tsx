"use client";

import { useEffect, useRef, useState } from "react";
import { FileUp, RefreshCw } from "lucide-react";
import type { IntegrationCard } from "@/lib/hooks/useIntegrations";
import CardShell from "./CardShell";
import { useHabits } from "@/lib/hooks/useHabits";
import { parseXunjiKeyFromMd } from "@/lib/xunji/import-md";
import dayjs from "dayjs";

const button = "min-h-10 rounded-lg border border-[var(--border)] px-3 py-2 text-xs disabled:opacity-40";
const field = "w-full min-w-0 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2";

/**
 * 训记卡片(spec 2026-09-24):卡面只留状态摘要,文件导入/绑定/间隔
 * 全部收进「管理」弹窗,结构照 BbdcCard。拉取式同步:
 * 服务端定时器自动跑,「立即同步」只是强制提前一轮。
 */
export default function XunjiCard({
  card,
  refresh, desktop=false,
}: {
  card: IntegrationCard;
  refresh: () => Promise<unknown>;
  desktop?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { habits } = useHabits(dayjs().format("YYYY-MM-DD"));
  const habitName = habits.find(habit => habit.id === card.hints.habitId)?.name ?? "未绑定";
  return (
    <CardShell
      card={card}
      action={
        <button className={button} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {card.configured ? "管理" : "连接"}
        </button>
      }
    >
      <p className="mt-1 break-words text-xs text-[var(--muted-foreground)]">
        关联习惯「{habitName}」 · {desktop ? "仅手动同步" : `每 ${card.hints.intervalMinutes} 分钟同步`}
      </p>
      {open && <XunjiDialog card={card} refresh={refresh} close={() => setOpen(false)} desktop={desktop}/>}
    </CardShell>
  );
}

export function XunjiDialog({
  card,
  refresh,
  close, desktop=false,
}: {
  card: IntegrationCard;
  refresh: () => Promise<unknown>;
  close: () => void;
  desktop?:boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const { habits } = useHabits(dayjs().format("YYYY-MM-DD"));
  const [habitId, setHabitId] = useState(card.hints.habitId ?? "");
  const [intervalMinutes, setIntervalMinutes] = useState(card.hints.intervalMinutes ?? "30");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      element?.close();
      document.body.style.overflow = overflow;
    };
  }, []);

  const run = async (fn: () => Promise<void>) => {
    if (writing.current) return;
    writing.current = true; setBusy(true); setNotice("");
    try {
      await fn();
    } finally {
      writing.current = false; setBusy(false);
    }
  };

  const save = () => run(async () => {
    const response = await fetch("/api/settings/integrations/xunji", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ habitId, intervalMinutes }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? "保存失败,请重试。");
    await refresh();
    setNotice("已保存,下次同步按新配置执行。");
  }).catch((error: Error) => setNotice(error.message));

  const syncNow = () => run(async () => {
    const response = await fetch("/api/settings/integrations/xunji/sync", { method: "POST" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message ?? "同步失败,请重试。");
    await refresh();
    setNotice(data.message ?? "已同步。");
  }).catch((error: Error) => setNotice(error.message));

  /**
   * 导入训记 App 给的 Skill md:本地解析出 xjllm_ key 并立即保存生效,
   * 文件不出浏览器。选择/拖入即完成,不需要再点保存。
   */
  const importFile = (file: File) => run(async () => {
    const key = parseXunjiKeyFromMd(await file.text());
    if (key === null) {
      setNotice("没在这个文件里找到 xjllm_ 开头的 Key,请确认是训记给的训练数据 Skill 文件。");
      return;
    }
    const response = await fetch("/api/settings/integrations/xunji", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ apiKey: key }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? "保存失败,请重试。");
    await refresh();
    setNotice("已从文件导入 Key 并生效,下次同步按新 Key 执行。");
  }).catch((error: Error) => setNotice(error.message));

  return (
    <dialog
      ref={dialog}
      aria-labelledby="xunji-title"
      onCancel={event => { event.preventDefault(); if (!writing.current) close(); }}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%_-_1rem)] max-w-lg overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--background)] p-0 text-[var(--foreground)] shadow-xl backdrop:bg-black/30"
    >
      <div className="sticky top-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--background)] px-5 py-3">
        <h2 id="xunji-title" className="font-bold">训记配置</h2>
        <button autoFocus className={button} disabled={busy} onClick={close}>关闭</button>
      </div>
      <div className="space-y-4 p-5 text-xs">
        <div className="rounded-lg bg-[var(--muted)] p-3"><h3 className="font-semibold">三步完成配置</h3><ol className="mt-2 list-decimal space-y-1 pl-5"><li>在训记 App 申请「训练数据 Open API」，下载 Skill md 文件。</li><li>导入文件（只在本机解析 Key），再选择你要关联的运动习惯并保存。</li><li>点击立即同步，核对最近 3 天训练记录和打卡结果。</li></ol><p className="mt-2">{desktop?"本地版不会定时拉取记录。":`服务器每 ${card.hints.intervalMinutes} 分钟自动拉取最近 3 天记录。`}</p></div>

        <fieldset disabled={busy} className="space-y-3 rounded-lg border border-[var(--border)] p-3">
          <div
            role="button" tabIndex={0} aria-label="选择或拖入 Skill 文件"
            onClick={() => filePicker.current?.click()}
            onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                filePicker.current?.click();
              }
            }}
            onDragOver={event => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={event => {
              event.preventDefault(); setDragging(false);
              const f = event.dataTransfer.files?.[0];
              if (f) void importFile(f);
            }}
            className={`flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed px-3 py-5 text-center transition-colors ${dragging ? "border-[var(--primary)] bg-[var(--accent)]" : "border-[var(--border)]"}`}
          >
            <FileUp size={16} className="text-[var(--muted-foreground)]" />
            <p className="font-semibold">把 Skill md 文件拖到这里,或点击选择文件</p>
            <p className="text-[var(--muted-foreground)]">
              {card.configured ? `已配置:${card.hints.apiKey},导入新文件即替换` : "识别 xjllm_ 开头的 Key,导入即生效"}
            </p>
            <input
              ref={filePicker} type="file" hidden accept=".md,text/markdown,text/plain"
              aria-label="导入 Skill 文件"
              onChange={event => { const f = event.target.files?.[0]; if (f) void importFile(f); event.target.value = ""; }}
            />
          </div>
          <label className="block">
            关联习惯
            <select aria-label="训记关联习惯" className={field} value={habitId} onChange={event => setHabitId(event.target.value)}>
              <option value="">未绑定</option>
              {habits.map(habit => <option key={habit.id} value={habit.id}>{habit.name}</option>)}
            </select>
          </label>
          {!desktop&&<label className="block">
            同步间隔(分钟)
            <input
              type="number" min={1} className={field} value={intervalMinutes}
              onChange={event => setIntervalMinutes(event.target.value)}
            />
          </label>}
          <div className="flex items-center gap-2">
            <button type="button" className={button} onClick={() => void save()}>
              保存
            </button>
            <button
              type="button"
              onClick={() => void syncNow()}
              disabled={busy || !card.configured}
              className="ml-auto flex shrink-0 items-center gap-1 rounded-full bg-[var(--primary)] px-3 py-1.5 font-semibold text-white disabled:opacity-40"
            >
              <RefreshCw size={11} />
              立即同步
            </button>
          </div>
        </fieldset>

        <div aria-live="polite" className="space-y-1">
          <p>{busy ? "正在处理…" : notice}</p>
          <p className="text-[var(--muted-foreground)]">
            打卡规则:当天训记有训练记录 → 打卡关联习惯,备注写概要(时长/动作数/组数/容量);训练在训记里删除后,重拉会自动摘除打卡。手写备注保留。
          </p>
        </div>
      </div>
    </dialog>
  );
}
