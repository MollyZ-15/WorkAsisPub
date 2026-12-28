"use client";

import { useRef, useState } from "react";
import useSWR from "swr";
import { folderNameFromRelativePaths, obsidianUri } from "@/lib/settings/obsidian-uri";

interface VaultInfo {
  path: string;
  absolutePath: string;
  source: "db" | "env" | "default";
  override: string | null;
  valid: boolean;
  aiSetup: { ready: boolean; error: string | null; switching: boolean; phase?: string };
  obsidianLocalPath: string | null;
}

const SOURCE_LABEL: Record<VaultInfo["source"], string> = {
  db: "界面设置",
  env: "环境变量",
  default: "默认",
};

const fetcher = async (url: string): Promise<VaultInfo> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as VaultInfo;
};

/** 数据位置卡:markdown(vault)存放目录,指到同步盘文件夹即随盘同步;保存后立即生效,不搬移已有文件。 */
export default function VaultCard() {
  const [saving, setSaving] = useState(false);
  const { data, mutate } = useSWR("/api/settings/vault", fetcher, { refreshInterval: saving ? 300 : 0 });
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [obsidianValue, setObsidianValue] = useState<string | null>(null);
  const [obsidianSaving, setObsidianSaving] = useState(false);
  const [obsidianError, setObsidianError] = useState<string | null>(null);

  const current = data?.override ?? "";
  const input = value ?? current;
  const isMac =
    typeof navigator !== "undefined" &&
    /Macintosh|Mac OS X/.test(navigator.userAgent);

  const saveObsidianLocal = async () => {
    if (obsidianSaving) return;
    setObsidianSaving(true);
    setObsidianError(null);
    try {
      const res = await fetch("/api/settings/vault", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ obsidianLocalPath: obsidianValue ?? data?.obsidianLocalPath ?? "" }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setObsidianError(body?.error ?? `保存失败: ${res.status}`);
        return;
      }
      await mutate();
    } catch (reason) {
      setObsidianError(`保存未确认,请刷新后重试:${reason instanceof Error ? reason.message : String(reason)}`);
    } finally {
      setObsidianSaving(false);
    }
  };

  const openObsidianLocal = () => {
    const uri = obsidianUri(data?.obsidianLocalPath ?? "");
    if (uri !== null) window.location.href = uri;
  };

  const pick = async () => {
    setPicking(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/vault/pick", { method: "POST" });
      const body = (await res.json()) as {
        canceled?: boolean;
        path?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(body.error ?? `选择失败: ${res.status}`);
        return;
      }
      if (body.canceled === true) return;
      if (typeof body.path === "string") setValue(body.path);
    } finally {
      setPicking(false);
    }
  };

  const openObsidian = async () => {
    if (!isMac) {
      const uri = obsidianUri(data?.absolutePath ?? "");
      if (uri !== null) window.location.href = uri;
      return;
    }
    setOpening(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/vault/obsidian", { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(body?.error ?? `打开失败: ${res.status}`);
      }
    } finally {
      setOpening(false);
    }
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
    const res = await fetch("/api/settings/vault", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: input }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      setError(body?.error ?? `保存失败: ${res.status}`);
      return;
    }
    // Drop all vault-dependent SWR and router state, not just this card's data.
    window.location.reload();
    } catch (reason) {
      setError(`保存未确认，请刷新状态后重试：${reason instanceof Error ? reason.message : String(reason)}`);
    } finally { setSaving(false); void mutate(); }
  };

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
      <h2 className="text-[15px] font-bold">数据位置</h2>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
        markdown(日记/目标/模板等)的本机存放目录。建议选择独立的本地文件夹；改动立即生效，只切换位置，不搬移已有文件。留空保存 = 恢复默认(环境变量 VAULT_PATH)。保存会直接覆盖 AGENTS.md、CLAUDE.md、.workasis/data-guide.md 和 .workasis/ai-setup.json，不备份或合并。先停止旧目录 AI 任务并安全完成写入，再切换；旧会话保留为历史。
      </p>
      {data !== undefined && (
        <p className="mt-2 text-xs break-all text-[var(--muted-foreground)]">
          当前:{data.absolutePath}({SOURCE_LABEL[data.source]}
          {data.valid ? "" : ",目录不可用"})
        </p>
      )}
      {data?.valid === true && (
        <>
          <button
            type="button"
            onClick={() => void openObsidian()}
            disabled={opening}
            className="mt-2 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
          >
            {opening ? "打开中…" : "在 Obsidian 中打开"}
          </button>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
            {isMac
              ? "首次使用会先请求退出 Obsidian（用于注册此目录为仓库），请在弹出确认时允许；之后点击即可打开。"
              : "首次请在本机 Obsidian 中将当前目录打开为仓库。之后可通过本按钮跳转；无需同步或 Ignis。"}
          </p>
        </>
      )}
      {data?.aiSetup?.ready === false && (
        <p className="mt-2 text-xs text-[#E5484D]" role="alert">
          <>当前目录 AI 已暂停，手动功能仍可使用。{data.aiSetup.error}。修复后可重新保存。</>
        </p>
      )}
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          value={input}
          onChange={(e) => setValue(e.target.value)}
          placeholder={data?.absolutePath ?? "请输入本机 vault 的完整绝对路径"}
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-transparent px-2.5 py-1.5 text-xs"
        />
        {isMac && <button
          type="button"
          onClick={() => void pick()}
          disabled={picking}
          className="shrink-0 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
        >
          {picking ? "选择中…" : "选择文件夹"}
        </button>}
        <button
          type="submit"
          disabled={saving || (input.trim() === current && data?.aiSetup?.ready !== false && !error)}
          className="shrink-0 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
        >
          保存
        </button>
      </form>
      {saving && <p role="status" className="mt-2 text-xs">停止任务 / 切换目录 / 初始化 / 恢复 AI / 完成：{{ stopping: "正在停止任务", switching: "正在切换目录", initializing: "正在初始化规则和索引", restoring: "正在恢复 AI", complete: "完成", error: "失败，可重试" }[data?.aiSetup?.phase ?? "stopping"] ?? "正在校验目录"}</p>}
      {error !== null && (
        <p className="mt-2 text-xs text-[#E5484D]" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * 「本机 Obsidian 仓库」区块:路径仅用于本机浏览器拼 obsidian:// URI 一键打开。
 */
export function ObsidianLocalSection(props: {
  value: string;
  saved: string | null;
  isMac: boolean;
  saving: boolean;
  error: string | null;
  onChange: (v: string) => void;
  onSave: () => void;
  onOpen: () => void;
}) {
  const openDisabled = !props.isMac || props.saved === null;
  const pickRef = useRef<HTMLInputElement>(null);
  const [pickHint, setPickHint] = useState<string | null>(null);

  const onPicked = (files: FileList | null) => {
    // 浏览器不暴露绝对路径,只能取文件夹名(obsidian:// 只需要仓库名)
    const name = folderNameFromRelativePaths(
      Array.from(files ?? []).map((f) => f.webkitRelativePath),
    );
    if (name === null) {
      setPickHint("未能从所选文件夹取到名字(可能是空文件夹),请手动输入");
      return;
    }
    setPickHint(null);
    props.onChange(name);
  };

  return (
    <div className="mt-3 border-t border-[var(--border)] pt-3">
      <h3 className="text-[13px] font-bold">本机 Obsidian 仓库</h3>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
        仅用于在本机浏览器一键打开 Obsidian,与服务器数据、同步无关。
        仓库名需与文件夹名一致;首次需在 Mac 的 Obsidian 里手动打开一次该文件夹。
      </p>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          props.onSave();
        }}
      >
        <input
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          placeholder="/Users/你/同步目录/workasis"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-transparent px-2.5 py-1.5 text-xs"
        />
        <button
          type="button"
          onClick={() => pickRef.current?.click()}
          className="shrink-0 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
        >
          选择文件夹
        </button>
        <button
          type="submit"
          disabled={props.saving || props.value.trim() === (props.saved ?? "")}
          className="shrink-0 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
        >
          {props.saving ? "保存中…" : "保存"}
        </button>
      </form>
      <input
        ref={pickRef}
        type="file"
        className="hidden"
        {...({ webkitdirectory: "" } as Record<string, string>)}
        onChange={(e) => {
          onPicked(e.target.files);
          e.target.value = "";
        }}
      />
      {pickHint !== null && (
        <p className="mt-1.5 text-xs text-[#E5484D]" role="alert">
          {pickHint}
        </p>
      )}
      <button
        type="button"
        onClick={props.onOpen}
        disabled={openDisabled}
        className="mt-2 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
      >
        在 Obsidian 中打开
      </button>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
        {props.isMac
          ? "「选择文件夹」只会填入文件夹名(浏览器限制,拿不到完整路径),不影响打开。若无反应,请确认该文件夹已在 Obsidian 中打开注册过。"
          : "请在安装了 Obsidian 的 Mac 浏览器中使用。"}
      </p>
      {props.error !== null && (
        <p className="mt-2 text-xs text-[#E5484D]" role="alert">
          {props.error}
        </p>
      )}
    </div>
  );
}
