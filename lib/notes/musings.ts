import path from "node:path";
import { lstat, stat } from "node:fs/promises";
import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";

/**
 * 随想 —— 生活域的主题笔记(`Personal/Notes/.../*.md`)。
 *
 * 与日记(某天)、复盘(某段周期)并列的第三种记录:有主题、长期生长,
 * 如「2027年预算」「旅行感想」。对称于工作域的 Work/wiki,但完全按
 * Obsidian 里的目录结构原样呈现(可任意嵌套),App 不加工层级:
 * 目录即目录,文件名即标题。新建(含文件夹)与编辑在 App 内完成;
 * 重命名、移动在 Obsidian 里做(与知识库同一边界)。
 */

export const MUSINGS_ROOT = "Personal/Notes";

export interface MusingEntry {
  /** vault 相对路径,如 Personal/Notes/理财/基金/主动.md */
  rel: string;
  /** 所在目录(相对 Personal/Notes,嵌套时含完整路径,如「理财/基金」);根下散记为空字符串 */
  topic: string;
  /** 标题(文件名去 .md) */
  title: string;
  /** 正文首段摘录,用于存档列表 */
  excerpt: string;
  /** 文件修改时间(epoch ms),全部视图的排序键 */
  mtime: number;
}

/** 目录/标题须是不含路径分隔符、控制字符与开头点的普通名字。 */
function isPlainName(value: string): boolean {
  return (
    value !== "" &&
    // eslint-disable-next-line no-control-regex
    !/[\\/\u0000-\u001f]/u.test(value) &&
    !value.startsWith(".") &&
    value !== ".." &&
    value.trim() === value
  );
}

/**
 * 校验随想 rel:Personal/Notes/ 下的 .md,任意深度,逐段拒绝符号链接。
 * 通过则返回原 rel;否则抛错。
 */
export async function safeMusingPath(store: VaultStore, rel: string) {
  const parts = rel.split("/");
  if (
    parts[0] !== "Personal" ||
    parts[1] !== "Notes" ||
    parts.length < 3 ||
    !rel.endsWith(".md") ||
    parts.slice(2).some((part) => !isPlainName(part.replace(/\.md$/, "")))
  ) {
    throw new Error("只允许访问 Personal/Notes/ 下的随想文件");
  }
  let current = store.rootPath;
  for (const part of parts) {
    current = path.join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink())
        throw new Error("不支持符号链接路径");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return rel;
}

/** 正文里取摘录:跳过 frontmatter 与标题行,取前几段非空文本。 */
function excerptOf(text: string): string {
  const body = text
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .slice(0, 3)
    .join(" ");
  return body.slice(0, 120);
}

/** 列出全部随想(任意嵌套深度,含 mtime,新的在前)。 */
export async function listMusings(store: VaultStore): Promise<MusingEntry[]> {
  const files = (await store.listFiles(MUSINGS_ROOT)).filter((rel) =>
    rel.endsWith(".md"),
  );
  const entries = await Promise.all(
    files.map(async (rel) => {
      const [text, mtime] = await Promise.all([
        store.readTextIfExists(rel),
        stat(path.join(store.rootPath, rel))
          .then((s) => s.mtimeMs)
          .catch(() => 0),
      ]);
      const inner = rel.slice(`${MUSINGS_ROOT}/`.length);
      const segments = inner.split("/");
      return {
        rel,
        topic: segments.slice(0, -1).join("/"),
        title: segments.at(-1)!.replace(/\.md$/, ""),
        excerpt: excerptOf(text ?? ""),
        mtime,
      };
    }),
  );
  return entries.sort((a, b) => b.mtime - a.mtime);
}

/**
 * 列出 Notes 下的全部目录(含空目录、含嵌套父级),相对 Notes 的路径,
 * 如 ["理财", "理财/基金", "旅行"]。用于目录树渲染与新建落点。
 */
export async function listMusingDirs(store: VaultStore): Promise<string[]> {
  const dirs = await store.listDirs(MUSINGS_ROOT);
  return dirs.map((rel) => rel.slice(`${MUSINGS_ROOT}/`.length));
}

/** 校验相对 Notes 的目录路径(可嵌套);非法抛错,合法返回清理后的路径。 */
function cleanMusingDir(dir: string): string {
  const clean = dir.trim().replace(/^\/+|\/+$/g, "");
  if (clean !== "" && clean.split("/").some((segment) => !isPlainName(segment))) {
    throw new Error("目录名不能包含控制字符或以点开头");
  }
  return clean;
}

/** 新建文件夹;folder 相对 Notes(可嵌套,如「理财/基金」)。 */
export async function createMusingDir(store: VaultStore, folder: string) {
  const clean = cleanMusingDir(folder);
  if (clean === "") throw new Error("文件夹名不能为空");
  await store.createDir(`${MUSINGS_ROOT}/${clean}`);
}

/** 读单篇;不存在返回 null。 */
export async function readMusing(store: VaultStore, rel: string) {
  await safeMusingPath(store, rel);
  return store.readTextIfExists(rel);
}

/** 整体覆写单篇(自动保存);文件必须已存在。 */
export async function writeMusing(store: VaultStore, rel: string, text: string) {
  await safeMusingPath(store, rel);
  await store.updateText(rel, (_current, exists) => {
    if (!exists) throw new Error("随想不存在,可能已在 Obsidian 里移动或删除");
    return text;
  });
}

/**
 * 新建随想;同名时自动追加 -2/-3。返回实际落盘的 rel。
 * topic 支持嵌套路径(如「理财/基金」),为空字符串时落在 Notes/ 根下。
 */
export async function createMusing(
  store: VaultStore,
  topic: string,
  title: string,
): Promise<string> {
  const cleanTopic = cleanMusingDir(topic);
  const cleanTitle = title.trim().replace(/\.md$/, "");
  if (!isPlainName(cleanTitle)) {
    throw new Error("标题不能为空,也不能包含 /");
  }
  const rel =
    cleanTopic === ""
      ? `${MUSINGS_ROOT}/${cleanTitle}.md`
      : `${MUSINGS_ROOT}/${cleanTopic}/${cleanTitle}.md`;
  await safeMusingPath(store, rel);
  return store.writeTextUnique(rel, `# ${cleanTitle}\n`);
}

/** 随想「日期」占位:存档混排时用 mtime 的日期部分。 */
export function musingDateKey(entry: MusingEntry): string {
  return dayjs(entry.mtime).format("YYYY-MM-DD");
}
