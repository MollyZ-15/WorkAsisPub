import dayjs from "dayjs";
import path from "node:path";
import { parseFrontmatter } from "./frontmatter";
import { BlockMissingError, VaultStore } from "./store";
import { readDailyFacts } from "./daily-schema";

/** 当日笔记骨架：frontmatter 预置位 + 应用区块标记 + 自由书写区标题。 */
export const DAILY_SKELETON = `---
habits: {}
habit_notes: {}
quantities: {}
---

<!-- workasis:media:start -->
<!-- workasis:media:end -->

## 生活小记

<!-- workasis:notes:start -->
<!-- workasis:notes:end -->

## 复盘
`;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Reuse the daily-notes writer for each vault across API requests.
const dailyWriters = new Map<string, DailyNotes>();

export function dailyNotesFor(root: string): DailyNotes {
  const key = path.resolve(root);
  let daily = dailyWriters.get(key);
  if (!daily) {
    daily = new DailyNotes(new VaultStore(key));
    dailyWriters.set(key, daily);
  }
  return daily;
}

export class NotesConflictError extends Error {
  constructor() {
    super("小记已在其他地方修改，未覆盖新内容。请保留当前草稿，重新打开最新小记后再编辑。");
    this.name = "NotesConflictError";
  }
}

function notesSection(body: string) {
  const match = /(<!-- workasis:notes:start -->\n)([\s\S]*?)<!-- workasis:notes:end -->/.exec(body);
  if (!match) return null;
  const start = match.index + match[1].length;
  return { start, end: start + match[2].length, notes: match[2].trim() };
}

export function dailyRel(date: string): string {
  if (!DATE_RE.test(date) || dayjs(date).format("YYYY-MM-DD") !== date) {
    throw new Error(`非法的日期格式（期望 YYYY-MM-DD）: ${date}`);
  }
  return `Daily/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`;
}

/** media 区块中的一条照片记录：vault 相对路径 + 归属习惯。 */
export interface MediaItem {
  path: string;
  habit?: string;
}

/**
 * DailyNotes — 每日笔记模块（Daily/YYYY/MM/YYYY-MM-DD.md）。
 *
 * - ensure：幂等创建骨架，已有内容一个字节不动；
 * - appendNote：追加到「生活小记」区内的 workasis:notes 标记之间，
 *   标记外（Obsidian 手写）内容永不丢失；
 * - readDay：读回 habits 与 notes 标记内文本，不依赖标题。
 */
export class DailyNotes {
  private readonly store: VaultStore;

  constructor(store: VaultStore) {
    this.store = store;
  }

  async ensure(date: string): Promise<void> {
    await this.store.createIfMissing(this.rel(date), DAILY_SKELETON);
  }

  async appendNote(date: string, text: string): Promise<void> {
    await this.ensure(date);
    await this.store.updateBlock(this.rel(date), "notes", (current) => {
      const line = text.endsWith("\n") ? text : `${text}\n`;
      const existing = current.replace(/\n+$/, "");
      return existing ? `${existing}\n${line}` : line;
    });
    // 成就提取:内容 hash 未变时它是 no-op;失败静默,不影响写入。
    void import("@/lib/achievements/trigger")
      .then((m) => m.scheduleExtraction(date))
      .catch(() => {});
  }

  /** Replace marker-owned notes, checking the editor snapshot inside the write queue. */
  async replaceNotes(date: string, text: string, originalNotes: string): Promise<string> {
    const notes = text.trim();
    await this.store.updateText(this.rel(date), (current, exists) => {
      const raw = exists ? current : DAILY_SKELETON;
      const { body } = parseFrontmatter(raw);
      const section = notesSection(body);
      if ((section?.notes ?? "") !== originalNotes) throw new NotesConflictError();
      if (!section) throw new BlockMissingError(this.rel(date), "notes");
      const replacement = notes ? `${notes}\n` : "";
      // Splice the original bytes rather than reserializing frontmatter or other sections.
      const offset = raw.length - body.length;
      return raw.slice(0, offset + section.start) + replacement + raw.slice(offset + section.end);
    }, { checked: true, backup: true });
    // 成就提取:内容 hash 未变时它是 no-op;失败静默,不影响写入。
    void import("@/lib/achievements/trigger")
      .then((m) => m.scheduleExtraction(date))
      .catch(() => {});
    return notes;
  }

  /**
   * 在 workasis:media 区块追加一行 Obsidian 嵌入 `![[路径]]`，
   * 行尾带 `<!-- habit:xx -->` 注释（Obsidian 预览不可见）标记归属习惯，
   * 供照片条按习惯过滤与日志 📷 标记使用。
   */
  async appendMedia(date: string, relPath: string, habit: string): Promise<void> {
    await this.ensure(date);
    // 去掉会破坏 ![[...]] / <!-- --> 语法的字符（去掉 <> 后 --> 无法成形）
    const safeHabit = habit.replace(/[[\]<>]/g, "");
    await this.store.updateBlock(this.rel(date), "media", (current) => {
      const line = `![[${relPath}]] <!-- habit:${safeHabit} -->\n`;
      const existing = current.replace(/\n+$/, "");
      return existing ? `${existing}\n${line}` : line;
    });
  }

  /** 读回当日 media 区块的嵌入列表（按写入顺序）。 */
  async readMedia(date: string): Promise<MediaItem[]> {
    const raw = await this.store.readFile(this.rel(date));
    const { body } = parseFrontmatter(raw);
    const block =
      /<!-- workasis:media:start -->\n([\s\S]*?)<!-- workasis:media:end -->/.exec(
        body
      )?.[1] ?? "";
    const items: MediaItem[] = [];
    for (const line of block.split("\n")) {
      const m = /^!\[\[([^\]]+)\]\](?:\s*<!--\s*habit:(.+?)\s*-->)?\s*$/.exec(
        line.trim()
      );
      if (m?.[1]) {
        items.push(m[2] ? { path: m[1], habit: m[2] } : { path: m[1] });
      }
    }
    return items;
  }

  async readDay(
    date: string
  ): Promise<{ habits: Record<string, boolean>; notes: string }> {
    const raw = await this.store.readFile(this.rel(date));
    const { data, body } = parseFrontmatter(raw);

    const { habits } = readDailyFacts(data);

    const notes = notesSection(body)?.notes ?? "";

    return { habits, notes };
  }

  private rel(date: string): string {
    return dailyRel(date);
  }
}

/**
 * 连续记录天数：从 today 向前数，每天有「任一习惯打卡为 true 或
 * 生活小记非空」的笔记即算记录。today 当天还没记录时从昨天起算
 * （宽限未结束的当天）。只有骨架（ensure 创建但无内容）不算记录。
 */
export async function recordStreak(
  store: VaultStore,
  today: string
): Promise<number> {
  const daily = new DailyNotes(store);
  const recorded = async (date: string): Promise<boolean> => {
    const day = await daily.readDay(date);
    return (
      day.notes.trim() !== "" || Object.values(day.habits).some((v) => v)
    );
  };

  let cursor = dayjs(today).startOf("day");
  if (!(await recorded(cursor.format("YYYY-MM-DD")))) {
    cursor = cursor.subtract(1, "day");
  }
  let streak = 0;
  while (await recorded(cursor.format("YYYY-MM-DD"))) {
    streak++;
    cursor = cursor.subtract(1, "day");
  }
  return streak;
}
