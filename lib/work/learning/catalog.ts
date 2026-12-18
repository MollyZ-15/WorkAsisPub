import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { RAW, WIKI, safePath } from "./files";

/** Only actual, visible source directories are offered as capture destinations. */
export async function sourceDirectories(store: VaultStore): Promise<string[]> {
  const result: string[] = [];
  async function walk(rel: string) {
    await safePath(store, `${rel}/note.md`);
    let entries;
    try { entries = await readdir(path.join(store.rootPath, rel), { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
    if (rel !== RAW) result.push(rel);
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "assets") await walk(`${rel}/${entry.name}`);
    }
  }
  await walk(RAW);
  return result.sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
}

export async function captureDirectory(store: VaultStore, directory: string) {
  await safePath(store, `${directory}/note.md`);
  const known = await sourceDirectories(store);
  if (known.includes(directory)) return directory;
  // 会议纪要的 年/月 子目录允许按需新建（路由按时间推导，目录可能尚不存在）。
  const meeting = /^(Work\/raw\/[^/]+\/会议纪要)\/20\d{2}\/(0[1-9]|1[0-2])$/.exec(directory);
  if (meeting && known.includes(meeting[1])) {
    await mkdir(path.join(store.rootPath, directory), { recursive: true });
    return directory;
  }
  throw new Error("请选择现有的原始资料目录");
}

export function suggestDirectory(title: string, content: string, directories: string[]) {
  const text = `${title}\n${content}`.toLowerCase();
  const leaf = (d: string) => d.split("/").at(-1) ?? "";

  // 会议纪要：自动落到 年/月 子目录（优先用正文里的日期，否则当前月）。
  if (/会议|纪要|参会|议程|周会|例会|meeting|minutes/.test(text)) {
    const root = directories.find(d => d.endsWith("/会议纪要"));
    if (root) {
      const mentioned = /(20\d{2})[-/.年](0?[1-9]|1[0-2])[-/.月]/.exec(content);
      const now = new Date();
      const year = mentioned?.[1] ?? String(now.getFullYear());
      const month = (mentioned?.[2] ?? String(now.getMonth() + 1)).padStart(2, "0");
      return { directory: `${root}/${year}/${month}`, reason: "内容包含会议或讨论记录，已按当前月份归档", method: "rules" as const };
    }
  }
  // Match existing project / learning topic folders by name; do not invent folders.
  const named = (prefix: string) => directories.filter(d => d.startsWith(prefix) && d !== prefix)
    .sort((a, b) => b.length - a.length)
    .find(d => { const name = leaf(d); return name.length > 1 && !/^\d{4}(-\d{2})?$/.test(name) && text.includes(name.toLowerCase()); });
  const project = named(`${RAW}/01-我的项目`);
  if (project) return { directory: project, reason: "内容提到了已有项目", method: "rules" as const };
  const topic = named(`${RAW}/02-各种学习`);
  if (topic) return { directory: topic, reason: "内容提到了已有学习专题", method: "rules" as const };
  return { directory: directories.find(d => d.endsWith("/其他")) ?? directories[0] ?? "", reason: "暂未识别明确归属，可自行调整", method: "rules" as const };
}

/** Actual folders, including empty ones, for directory browsing. */
export async function learningDirectories(store: VaultStore) {
  const result: string[] = [];
  async function walk(rel: string) {
    await safePath(store, `${rel}/note.md`);
    let entries;
    try { entries = await readdir(path.join(store.rootPath, rel), { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
    result.push(rel);
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "assets") await walk(`${rel}/${entry.name}`);
    }
  }
  await walk(RAW);
  await walk(WIKI);
  return result;
}

export async function createLearningFolder(store: VaultStore, rel: string) {
  await safePath(store, `${rel}/note.md`);
  const parent = rel.split("/").slice(0, -1).join("/");
  if (!(await learningDirectories(store)).includes(parent)) throw new Error("请选择现有目录");
  try { await mkdir(path.join(store.rootPath, rel)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("同名文件或文件夹已存在");
    throw error;
  }
  return rel;
}

export async function createLearningNote(store: VaultStore, rel: string) {
  await safePath(store, rel);
  if (!rel.endsWith(".md")) throw new Error("请选择 Markdown 文件名");
  const parent = rel.split("/").slice(0, -1).join("/");
  if (!(await learningDirectories(store)).includes(parent)) throw new Error("请选择现有目录");
  const title = path.basename(rel, ".md");
  if (!title.trim() || title.length > 200) throw new Error("请输入有效的文档名称");
  try { await writeFile(path.join(store.rootPath, rel), `# ${title}\n`, { flag: "wx" }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("同名文件或文件夹已存在");
    throw error;
  }
  return rel;
}
