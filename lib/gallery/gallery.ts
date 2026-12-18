import { VaultStore } from "@/lib/vault/store";
import { DailyNotes, dailyRel } from "@/lib/vault/daily";
import { readHabitDefs, type HabitDefinition } from "@/lib/habits/definitions";

/** 画册照片条目：拍摄日期 + vault 相对路径 + 归属习惯。 */
export interface GalleryPhoto {
  date: string;
  path: string;
  habit?: string;
  habitName?: string;
}

function resolveHabit(defs: HabitDefinition[], reference: string | undefined) {
  const byId = defs.find((def) => def.id === reference);
  if (byId) return byId;
  const named = defs.filter((def) => def.name === reference);
  return named.length === 1 ? named[0] : undefined;
}

const DATE_FILE_RE = /\/(\d{4}-\d{2}-\d{2})\.md$/;
export const MONTH_RE = /^\d{4}-\d{2}$/;

/**
 * 汇总每日笔记 media 区块的打卡照片，可按月份(YYYY-MM)与习惯过滤，
 * 按日期升序返回。照片关联以笔记为准(media 区块是唯一带习惯归属的来源)。
 */
export async function listCheckinPhotos(
  store: VaultStore,
  filter: { month?: string; habit?: string } = {}
): Promise<GalleryPhoto[]> {
  const files = await store.listFiles("Daily");
  const defs = await readHabitDefs(store);
  const filterId = resolveHabit(defs, filter.habit)?.id ?? filter.habit;
  const daily = new DailyNotes(store);
  const photos: GalleryPhoto[] = [];
  for (const file of files) {
    const date = DATE_FILE_RE.exec(file)?.[1];
    if (date === undefined) continue;
    try {
      if (file !== dailyRel(date)) continue;
    } catch {
      continue;
    }
    if (filter.month !== undefined && !date.startsWith(filter.month)) continue;
    for (const m of await daily.readMedia(date)) {
      const def = resolveHabit(defs, m.habit);
      if (filterId !== undefined && (def?.id ?? m.habit) !== filterId) continue;
      photos.push({
        date,
        path: m.path,
        ...(m.habit !== undefined ? { habit: m.habit } : {}),
        ...(m.habit !== undefined ? { habitName: def?.name ?? m.habit } : {}),
      });
    }
  }
  photos.sort((a, b) => a.date.localeCompare(b.date));
  return photos;
}

/**
 * 画册标题清洗为安全文件名：去路径分隔符/控制字符/markdown 嵌入语法字符。
 * 清洗后为空返回 ""。
 */
export function sanitizeGalleryTitle(title: string): string {
  return title
    .replace(/[\/\\?%*:|"<>\][\x00-\x1f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 把选中的照片生成 markdown 画册落 Gallery/<标题>.md（重名自动加序号），
 * 按日期分组、组内保持传入顺序，Obsidian 打开即可看到嵌入照片。
 * 返回实际写入的 vault 相对路径。
 */
export async function generateGallery(
  store: VaultStore,
  input: { title: string; photos: GalleryPhoto[] }
): Promise<string> {
  const title = sanitizeGalleryTitle(input.title);
  if (title === "") throw new Error("画册标题不能为空");
  if (input.photos.length === 0) throw new Error("至少选择一张照片");
  const defs = await readHabitDefs(store);

  const byDate = new Map<string, GalleryPhoto[]>();
  for (const p of input.photos) {
    const group = byDate.get(p.date) ?? [];
    group.push(p);
    byDate.set(p.date, group);
  }

  const lines: string[] = [`# ${title}`, ""];
  for (const date of [...byDate.keys()].sort()) {
    lines.push(`## ${date}`, "");
    for (const p of byDate.get(date)!) {
      const habitName = resolveHabit(defs, p.habit)?.name ?? p.habit;
      lines.push(habitName !== undefined ? `![[${p.path}]] ${habitName}` : `![[${p.path}]]`);
    }
    lines.push("");
  }
  return store.writeTextUnique(`Gallery/${title}.md`, `${lines.join("\n")}\n`);
}
