import dayjs from "dayjs";
import { BlockMissingError, VaultStore } from "./store";
import { dailyRel, DAILY_SKELETON } from "./daily";
import { readHabitDefs } from "../habits/definitions";
import { FactNotFoundError } from "./records";

/** 附件根目录（vault 相对路径），打卡照片按月分子目录存放。 */
export const ATTACHMENTS_ROOT = "Personal/Attachments";

/** 允许的图片 MIME → 扩展名（MIME 与扩展名以白名单为准，不信原始文件名）。 */
const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/heic": ".heic",
  "image/heif": ".heif",
};

/** 单张照片大小上限。 */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export function extForMime(mime: string): string | null {
  return EXT_BY_MIME[mime.toLowerCase()] ?? null;
}

/**
 * 保存一张打卡照片：写入 Personal/Attachments/Habits/YYYY/MM/（原子写 + 重名去重），
 * 并在当日笔记 workasis:media 区块追加 ![[...]] 嵌入。返回 vault 相对路径。
 */
export async function saveHabitPhoto(
  store: VaultStore,
  input: { date: string; habit: string; mime: string; data: Uint8Array }
): Promise<string> {
  const ext = extForMime(input.mime);
  if (ext === null) {
    throw new Error(`不支持的图片类型: ${input.mime}`);
  }
  if (input.data.byteLength > MAX_PHOTO_BYTES) {
    throw new Error("照片超过 10MB 上限");
  }
  const month = `${input.date.slice(0, 4)}/${input.date.slice(5, 7)}`;
  const time = dayjs().format("HHmmss");
  const name = `${input.habit}-${input.date.replaceAll("-", "")}-${time}${ext}`;
  const noteRel = dailyRel(input.date);
  return store.writeBinaryUnique(
    `${ATTACHMENTS_ROOT}/Habits/${month}/${name}`,
    input.data,
    { rel: noteRel, transform: async (current, exists, binaryRel) => {
      if (!(await readHabitDefs(store)).some(def => def.id === input.habit && !def.deleted)) throw new FactNotFoundError("Habit does not exist or is deleted");
      const raw = exists ? current : DAILY_SKELETON;
      const block = /(<!-- workasis:media:start -->\n)([\s\S]*?)(<!-- workasis:media:end -->)/;
      if (!block.test(raw)) throw new BlockMissingError(noteRel, "media");
      const safeHabit = input.habit.replace(/[[\]<>]/g, "");
      return raw.replace(block, (_match, start, inner: string, end) => {
        const prior = inner.replace(/\n+$/, "");
        return `${start}${prior ? `${prior}\n` : ""}![[${binaryRel}]] <!-- habit:${safeHabit} -->\n${end}`;
      });
    } },
  );
}
