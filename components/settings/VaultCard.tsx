"use client";

import { useRef, useState } from "react";
import useSWR from "swr";
import { folderNameFromRelativePaths, obsidianUri } from "@/lib/settings/obsidian-uri";
import { desktopSettings } from "@/lib/settings/desktop-settings";

interface VaultInfo {
  path: string;
  absolutePath: string;
  source: "db" | "env" | "default";
  override: string | null;
  valid: boolean;
  aiSetup: { ready: boolean; error: string | null; switching: boolean; phase?: string };
  obsidianLocalPath: string | null;
  desktop?: boolean;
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
  const { data, error: loadError, mutate } = useSWR("/api/settings/vault", fetcher, { refreshInterval: saving ? 300 : 0 });
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [obsidianSetup, setObsidianSetup] = useState<string | null>(null);
  const [obsidianError, setObsidianError] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [backupStatus, setBackupStatus] = useState("");

  const current = data?.override ?? "";
  const input = value ?? current;
  const isMac =
    typeof navigator !== "undefined" &&
    /Macintosh|Mac OS X/.test(navigator.userAgent);

  const pick = async () => {
    setPicking(true);
    setError(null);
    try {
      if (data?.desktop) {
        const bridge = desktopSettings();
        if (!bridge) throw new Error("无法使用本机选择窗口，可以手动填写完整目录。");
        const result = await bridge.pickDirectory(data.absolutePath);
        if (!result.canceled && typeof result.path === "string") {
          setValue(result.path);
          setAcknowledged(false);
        }
        return;
      }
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
    } catch {
      setError("选择文件夹失败，请重试或手动填写完整目录。");
    } finally {
      setPicking(false);
    }
  };

  const openObsidian = async () => {
    // The isolated desktop can read the exact local Obsidian registry;
    // do not guess the vault by its basename (often just "vault").
    if (data?.desktop) {
      setOpening(true);
      setObsidianError(null);
      setObsidianSetup(null);
      try {
        const res = await fetch("/api/settings/vault/obsidian", { method: "POST", cache: "no-store" });
        if (!res.ok) throw new Error(`检查 Obsidian 仓库失败: ${res.status}`);
        const status = await res.json();
        if (status.status === "registered" && typeof status.uri === "string") {
          window.location.href = status.uri;
        } else if (status.status === "registration_required") {
          setObsidianSetup(status.reason);
          // Opens the manager, never writes or registers a vault automatically.
          window.location.href = "obsidian://choose-vault";
        } else throw new Error("无法确认 Obsidian 仓库状态");
      } catch (reason) {
        setObsidianError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        setOpening(false);
      }
      return;
    }
    if (!isMac) {
      const uri = obsidianUri(data?.absolutePath ?? "");
      if (uri !== null) window.location.href = uri;
      return;
    }
    setOpening(true);
    setObsidianError(null);
    try {
      const res = await fetch("/api/settings/vault/obsidian", { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setObsidianError(body?.error ?? `打开失败: ${res.status}`);
      }
    } finally {
      setOpening(false);
    }
  };

  const save = async () => {
    if (saving || (data?.desktop && !acknowledged)) return;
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

  async function openBackupFolder() {
    setBackupStatus("");
    try {
      const bridge = desktopSettings();
      if (!bridge || !(await bridge.openDataFolder()).ok) throw Error();
      setBackupStatus("已打开数据目录。");
    } catch {
      setBackupStatus("无法打开数据目录，请通过菜单 WorkAsis → 打开数据目录，或在文件管理器中打开。");
    }
  }

  return (
    <>
      <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
        <div>
          <h2 className="font-bold">数据位置</h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--muted-foreground)]">笔记、任务和复盘等 Markdown 数据保存在本机文件夹，无需同步到云端。</p>
        </div>
        {loadError && <p role="alert" className="text-sm text-red-600">读取目录失败。<button type="button" className="ml-2 underline" onClick={()=>void mutate()}>重试</button></p>}
        {!data && !loadError && <p role="status" className="text-sm">正在读取当前数据目录…</p>}
        {data && (
          <div className="rounded-lg bg-[var(--muted)] p-4 text-sm">
            <label className="font-semibold" htmlFor="current-vault-path">当前笔记目录</label>
            <input id="current-vault-path" readOnly value={data.absolutePath} onFocus={e=>e.currentTarget.select()}
              className="mt-2 block w-full rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-2"/>
            <p className="mt-2 text-[var(--muted-foreground)]">{data.source==="db"?"自定义目录":data.desktop?"默认本机目录":SOURCE_LABEL[data.source]} · {data.valid?"可以读写":"目录不可用"}</p>
          </div>
        )}
        {data?.aiSetup?.ready === false && (
          <p className="text-sm text-red-600" role="alert">当前目录 AI 已暂停，手动功能仍可使用。{data.aiSetup.error}。修复后可重新保存。</p>
        )}
        <details className="rounded-lg border border-[var(--border)] p-4">
          <summary className="font-semibold">更改数据目录（高级）</summary>
          <p className="mt-3 text-sm leading-relaxed text-[var(--muted-foreground)]">选择一个已存在的文件夹。切换只改变文件位置的引用，不会搬移旧笔记。先备份目标目录，并确保没有其他 AI 任务正在写入。</p>
          <div className="mt-3 rounded-lg bg-[var(--muted)] p-3 text-sm leading-relaxed">
            <p className="font-semibold">切换前请确认</p>
            <p className="mt-1">AGENTS.md 缺失时补齐，精确匹配的旧默认规则先备份再升级，自定义内容保持不变。CLAUDE.md、.workasis/data-guide.md 与 .workasis/ai-setup.json 缺失时初始化；精确旧版可备份升级，用户修改的辅助文件不覆盖。</p>
          </div>
          <form className="mt-4 space-y-3" onSubmit={e=>{e.preventDefault();void save();}}>
            <label htmlFor="new-vault-path" className="block font-semibold">要使用的新目录</label>
            <input id="new-vault-path" value={input} onChange={e=>{setValue(e.target.value);setAcknowledged(false);}}
              placeholder="留空恢复默认目录"
              className="w-full min-w-0 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2"/>
            <div className="flex flex-wrap gap-2">
              {(isMac || data?.desktop)&&<button type="button" onClick={()=>void pick()} disabled={picking}
                className="rounded-lg border border-[var(--border)] px-4 py-2 font-semibold disabled:opacity-40">{picking?"选择中…":"选择文件夹"}</button>}
              <button type="button" onClick={()=>{setValue("");setAcknowledged(false);}}
                className="rounded-lg border border-[var(--border)] px-4 py-2 font-semibold">恢复默认目录</button>
            </div>
            {data?.desktop&&<label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 size-4" checked={acknowledged} onChange={e=>setAcknowledged(e.target.checked)}/>
              <span>我已了解目录切换和托管文件更新的影响，并备份了必要资料。</span>
            </label>}
            <button type="submit" disabled={!data||saving||(data.desktop&&!acknowledged)||(input.trim()===current&&data.aiSetup?.ready!==false&&!error)}
              className="rounded-lg bg-[var(--primary)] px-4 py-2 font-semibold text-white disabled:opacity-40">{saving?"正在切换…":"保存并切换目录"}</button>
          </form>
          {saving && <p role="status" className="mt-2 text-sm">{{ stopping:"正在停止任务", switching:"正在切换目录", initializing:"正在初始化规则和索引", restoring:"正在恢复 AI", complete:"完成", error:"失败，可重试" }[data?.aiSetup?.phase??"stopping"]??"正在校验目录"}</p>}
        </details>
        {error!==null&&<p className="text-sm text-red-600" role="alert">{error}</p>}
      </section>
      <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
        <div><h2 className="font-bold">Obsidian（可选）</h2><p className="mt-1 text-sm leading-relaxed text-[var(--muted-foreground)]">如果你已安装 Obsidian，可以用它编辑当前目录的 Markdown 笔记；没有安装也不影响 WorkAsis。</p></div>
        <button type="button" onClick={()=>void openObsidian()} disabled={opening||data?.valid!==true}
          className="rounded-lg border border-[var(--border)] px-4 py-2 font-semibold disabled:opacity-40">{opening?"打开中…":"在 Obsidian 中打开"}</button>
        <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">{data?.desktop
          ?"首次使用请在 Obsidian 仓库管理器选择当前笔记目录，再回到这里点击打开。不会自动启用同步或改写 Obsidian 配置。"
          :isMac?"首次使用会先请求退出 Obsidian（用于注册此目录为仓库），请在弹出确认时允许；之后点击即可打开。"
          :"首次请在本机 Obsidian 中将当前目录打开为仓库。之后可通过本按钮跳转。"}</p>
        {data?.desktop&&obsidianSetup&&<DesktopObsidianSetup path={data.absolutePath} reason={obsidianSetup}/>}
        {obsidianError!==null&&<p role="alert" className="text-sm text-red-600">{obsidianError}</p>}
      </section>
      {data?.desktop&&<section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
        <div><h2 className="font-bold">本机备份</h2><p className="mt-1 text-sm leading-relaxed text-[var(--muted-foreground)]">备份不需要第三方服务。WorkAsis 不会自动上传或复制你的资料。</p></div>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>记录上面显示的当前笔记目录。</li>
          <li>打开本机数据文件夹，然后完全退出 WorkAsis。</li>
          <li>将当前笔记目录和数据文件夹中的 data 目录复制到安全的独立位置。若笔记目录已在数据文件夹内，可整体备份。</li>
        </ol>
        <button type="button" onClick={()=>void openBackupFolder()} className="rounded-lg border border-[var(--border)] px-4 py-2 font-semibold">打开本机数据文件夹</button>
        {backupStatus&&<p role="status" className="text-sm">{backupStatus}</p>}
      </section>}
    </>
  );
}


/** First-run hand-off uses Obsidian's own supported vault manager; no writes. */
export function DesktopObsidianSetup({ path, reason }: { path: string; reason: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [copyStatus, setCopyStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(path);
      setCopyStatus("已复制目录");
    } catch {
      // Managed desktops may deny clipboard permission. The user can
      // still manually copy the selected exact path without any network.
      input.current?.focus();
      input.current?.select();
      setCopyStatus("已选中目录，请按 Ctrl+C（Mac：⌘C）手动复制");
    }
  }
  const description = reason === "registry_missing"
    ? "未找到本机 Obsidian 配置，请确认已安装并运行过 Obsidian。"
    : reason === "registry_unreadable" || reason === "ambiguous"
      ? "未能确认唯一的仓库，请检查 Obsidian 的仓库管理器。"
      : "此目录尚未在 Obsidian 中登记为仓库。";
  return (
    <div className="mt-2 rounded-lg border border-[var(--border)] p-3 text-xs leading-relaxed" role="status">
      <p className="font-semibold">{description}</p>
      <p className="mt-1">在仓库管理器中选择「打开文件夹作为仓库」（Open folder as vault），粘贴下方完整目录。完成后回到 WorkAsis，再点「在 Obsidian 中打开」。已有文件不会被搬移。</p>
      <div className="mt-2 flex gap-2">
        <input aria-label="当前 Obsidian 仓库完整路径" value={path} readOnly ref={input} onFocus={e => e.currentTarget.select()} className="min-w-0 flex-1 rounded-lg border border-[var(--border)] px-2 py-1.5" />
        <button type="button" onClick={() => void copy()} className="rounded-lg border border-[var(--border)] px-2 py-1.5">复制目录</button>
      </div>
      <button type="button" onClick={() => { window.location.href = "obsidian://choose-vault"; }} className="mt-2 rounded-lg border border-[var(--border)] px-2 py-1.5">打开 Obsidian 仓库管理器</button>
      {copyStatus && <p className="mt-1">{copyStatus}</p>}
    </div>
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
