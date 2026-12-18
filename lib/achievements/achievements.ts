import { parseFrontmatter, serializeFrontmatter } from "../vault/frontmatter";
import { VaultStore } from "../vault/store";
import { readDomain, type Domain } from "../mode";
import {
  type AchievementImage,
  type ImageInput,
  textImage,
  orderedTextImageColor,
  parsePhotoCrop,
} from "./image";
import { storeImage } from "./image-storage";

/**
 * 成就读写层（Personal/Achievements/<title>.md，一条成就一个文件）。
 *
 * AI 提取经确认后落盘；进度里程碑由 milestones.ts 自动落盘。
 * frontmatter 应用字段：
 * title/note/date/type/goal/habit/domain；正文保留来源，小记独立于来源正文。
 * 里程碑包含稳定业务键，不随后续进度回退而删除。
 *
 * domain 是归属（Life / Work），由产生该条目的入口决定，**不按正文内容猜**。
 * 写入时只在归属为 Work 时落 `domain: work`：Life 条目保持与本变更之前逐字节
 * 相同的文件，缺省即 Life（design.md D2/D3）。读取一律走 `readDomain` 宽容回落。
 */

/** 落盘成就的来源类型；派生统计卡（streak/count）不落盘，不在此列。 */
export type AchievementType = "manual" | "goal" | "ai";

export interface Achievement {
  milestone?: AchievementMilestone;
  image: AchievementImage;
  /** vault 相对路径，如 Personal/Achievements/跑完第一个10公里.md */
  rel: string;
  /** 可编辑标题；旧文件回退到文件名。 */
  title: string;
  /** 成就发生日期，YYYY-MM-DD */
  date: string;
  type: AchievementType;
  /** 关联目标名（可选） */
  goal?: string;
  /** 关联习惯名（可选） */
  habit?: string;
  /** 正文（来源小记/备注），读取时保留，写入后不再经手 */
  body: string;
  /** 图片使用的小记，与 AI/目标来源正文分开。 */
  note: string;
  /** 归属模式；文件里缺 `domain` 即为 life（引入归属前的记录都是 Life）。 */
  domain: Domain;
}

export interface AchievementMilestone {
  key: string;
  entityId: string;
  kind: "percent" | "count" | "streak";
  threshold: number;
  unit: string;
}

/** 手动添加的输入；type 恒为 manual。 */
export interface AchievementInput {
  image?: ImageInput;
  title: string;
  date: string;
  note?: string;
  goal?: string;
  habit?: string;
  /** 归属；缺省为 life。由调用方（入口）给出，不从标题或正文推断。 */
  domain?: Domain;
}

export const ACHIEVEMENTS_ROOT = "Personal/Achievements";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES: readonly AchievementType[] = ["manual", "goal", "ai"];

/** title 用于文件名：去掉路径分隔符；结果为空抛错。 */
export function achievementRel(title: string): string {
  const safe = title.replace(/[\\/]/g, "").trim();
  if (safe === "") throw new Error(`非法的成就标题: ${title}`);
  return `${ACHIEVEMENTS_ROOT}/${safe}.md`;
}

/** 解析一篇成就文件；缺 date 或 frontmatter 损坏时抛错（由调用方容错）。 */
export function parseAchievement(rel: string, raw: string): Achievement {
  const m = /^([^/]+)\.md$/.exec(rel.slice(ACHIEVEMENTS_ROOT.length + 1));
  if (!m) throw new Error(`非法的成就文件路径: ${rel}`);
  const { data, body } = parseFrontmatter(raw);

  if (typeof data.date !== "string" || !DATE_RE.test(data.date)) {
    throw new Error(`成就 ${rel} 缺少合法的 date 字段`);
  }
  const type: AchievementType = TYPES.includes(data.type as AchievementType)
    ? (data.type as AchievementType)
    : "manual";

  const title =
    typeof data.title === "string" && data.title.trim() ? data.title : m[1];
  // Legacy AI/goal bodies may contain private diary excerpts.
  const note =
    typeof data.note === "string"
      ? data.note
      : type === "manual"
        ? body.trim()
        : "";
  const storedImage =
    data.image === undefined ? textImage(title) : parseImage(data.image);
  return {
    image:
      storedImage.mode === "photo"
        ? storedImage
        : textImage(title, note, storedImage.color),
    rel,
    title,
    note,
    date: data.date,
    type,
    ...(data.milestone && typeof data.milestone === "object" ? { milestone: data.milestone as AchievementMilestone } : {}),
    ...(typeof data.goal === "string" && data.goal !== ""
      ? { goal: data.goal }
      : {}),
    ...(typeof data.habit === "string" && data.habit !== ""
      ? { habit: data.habit }
      : {}),
    body: body.trim(),
    domain: readDomain(data.domain),
  };
}

export interface ListAchievementsResult {
  achievements: Achievement[];
  /** frontmatter 解析失败的文件：标记但不阻塞其他文件 */
  parseErrors: Array<{ rel: string; message: string }>;
}

/** 列出全部落盘成就，按日期倒序（同日期按文件名）；单篇损坏不阻塞整体。 */
export async function listAchievements(
  store: VaultStore,
): Promise<ListAchievementsResult> {
  const achievements: Achievement[] = [];
  const parseErrors: ListAchievementsResult["parseErrors"] = [];
  for (const file of await store.listDir(ACHIEVEMENTS_ROOT)) {
    if (!file.endsWith(".md")) continue;
    const rel = `${ACHIEVEMENTS_ROOT}/${file}`;
    try {
      achievements.push(parseAchievement(rel, await store.readFile(rel)));
    } catch (err) {
      parseErrors.push({
        rel,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  achievements.sort((a, b) =>
    a.date === b.date ? (a.rel < b.rel ? 1 : -1) : a.date < b.date ? 1 : -1,
  );
  return { achievements, parseErrors };
}

/** 确认队列上墙用的输入:type 为 ai/goal(AI 提取/目标达成)。 */
export interface TypedAchievementInput extends AchievementInput {
  type: AchievementType;
  sourceBody?: string;
}

/** Reads never reserve a position; explicit text colors count, photos do not. */
export async function nextAchievementColor(store: VaultStore) {
  const { achievements } = await listAchievements(store);
  return orderedTextImageColor(
    achievements.filter((a) => a.image.mode === "text").length,
  );
}

/**
 * 落一条成就:写 Personal/Achievements/<title>.md,
 * 同名文件已存在时自动追加 -2/-3 序号(同一标题可以上墙多次)。
 * 返回实际写入的 rel 路径。
 */
export async function createTypedAchievement(
  store: VaultStore,
  input: TypedAchievementInput,
): Promise<string> {
  const rel = achievementRel(input.title);
  const data: Record<string, unknown> = {
    title: input.title.trim(),
    note: input.note ?? "",
    date: input.date,
    type: input.type,
  };
  data.image = await storeImage(
    store,
    input.image,
    input.title,
    input.note ?? "",
  );
  // 只在 Work 时落字段：Life 条目保持与本变更之前完全相同的文件，
  // 「文件里没有 domain」与「domain: life」在读取侧等价。
  if (input.domain === "work") data.domain = "work";
  if (input.goal !== undefined && input.goal !== "") data.goal = input.goal;
  if (input.habit !== undefined && input.habit !== "") data.habit = input.habit;
  const note = input.sourceBody ?? input.note ?? "";
  try {
    return await store.writeTextUnique(rel, async () => {
      // Select and persist under the vault write queue, not during preview.
      const image = data.image as AchievementImage;
      if (image.mode === "text" && image.color === undefined) {
        data.image = { ...image, color: await nextAchievementColor(store) };
      }
      return serializeFrontmatter(data, note === "" ? "\n" : `\n${note}\n`);
    });
  } catch (error) {
    const image = data.image as AchievementImage;
    if (image.mode === "photo") await store.deleteFile(image.path);
    throw error;
  }
}

function parseImage(value: unknown): AchievementImage {
  if (!value || typeof value !== "object") throw new Error("非法的成就图片");
  const image = value as Record<string, unknown>;
  if (
    image.mode === "text" &&
    typeof image.title === "string" &&
    typeof image.text === "string"
  )
    return textImage(image.title, image.text, image.color);
  if (
    image.mode === "photo" &&
    typeof image.path === "string" &&
    /^Personal\/Attachments\/Achievements\/[a-zA-Z0-9-]+\.(jpg|png|webp)$/.test(
      image.path,
    ) &&
    typeof image.name === "string"
  )
    return {
      mode: "photo",
      path: image.path,
      name: image.name,
      crop: parsePhotoCrop(image.crop),
    };
  throw new Error("非法的成就图片");
}

export async function updateAchievement(
  store: VaultStore,
  rel: string,
  title: string,
  note: string,
  color?: unknown,
): Promise<Achievement> {
  if (!title.trim()) throw new Error("标题不能为空");
  if (
    !rel.startsWith(`${ACHIEVEMENTS_ROOT}/`) ||
    rel.includes("..") ||
    rel.includes("\\")
  )
    throw new Error("非法的成就路径");
  await store.updateText(rel, (raw) => {
    const achievement = parseAchievement(rel, raw);
    const { data, body } = parseFrontmatter(raw);
    data.title = title.trim();
    data.note = note;
    if (achievement.image.mode === "photo") {
      if (color !== undefined) throw new Error("照片成就不支持修改颜色");
    } else {
      data.image = textImage(
        title.trim(),
        note,
        color === undefined ? achievement.image.color : color,
      );
    }
    return serializeFrontmatter(data, body);
  });
  return parseAchievement(rel, await store.readFile(rel));
}

/** 删除一条成就:照片成就的附件一起清理。 */
export async function deleteAchievement(
  store: VaultStore,
  rel: string,
): Promise<void> {
  if (
    !rel.startsWith(`${ACHIEVEMENTS_ROOT}/`) ||
    rel.includes("..") ||
    rel.includes("\\")
  )
    throw new Error("非法的成就路径");
  const raw = await store.readTextIfExists(rel);
  if (raw === null) throw new Error("成就不存在");
  const achievement = parseAchievement(rel, raw);
  if (achievement.image.mode === "photo") {
    await store.deleteFile(achievement.image.path);
  }
  await store.deleteFile(rel);
}

/** 手动添加一条成就(type 恒为 manual)。 */
export async function createAchievement(
  store: VaultStore,
  input: AchievementInput,
): Promise<string> {
  return createTypedAchievement(store, { ...input, type: "manual" });
}
