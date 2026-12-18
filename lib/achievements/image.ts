import type { WallItem } from "./view";

export const TEXT_IMAGE_COLORS = {
  purple: "#ebe4f4",
  pink: "#fffee8",
  blue: "#d2f1f6",
  mauve: "#eaf4ee",
} as const;
export type TextImageColor = keyof typeof TEXT_IMAGE_COLORS;
export function orderedTextImageColor(index: number): TextImageColor {
  const palette = Object.keys(TEXT_IMAGE_COLORS) as TextImageColor[];
  return palette[index % palette.length];
}
export type TextImage = {
  mode: "text";
  title: string;
  text: string;
  color?: TextImageColor;
  habitName?: string;
};
export type PhotoCrop = { x: number; y: number; zoom: number };
export const DEFAULT_PHOTO_CROP: PhotoCrop = { x: 0.5, y: 0.5, zoom: 1 };

export function parsePhotoCrop(value: unknown): PhotoCrop {
  if (value === undefined) return { ...DEFAULT_PHOTO_CROP };
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("非法的照片裁剪范围");
  const crop = value as Record<string, unknown>;
  for (const [key, min, max] of [
    ["x", 0, 1],
    ["y", 0, 1],
    ["zoom", 1, 3],
  ] as const) {
    const n = crop[key];
    if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max)
      throw new Error("非法的照片裁剪范围");
  }
  return {
    x: crop.x as number,
    y: crop.y as number,
    zoom: crop.zoom as number,
  };
}

export function photoCropStyle(crop = DEFAULT_PHOTO_CROP) {
  const position = `${crop.x * 100}% ${crop.y * 100}%`;
  // Matching origins makes x/y the fraction of total overflow, including zoom.
  return {
    objectPosition: position,
    transformOrigin: position,
    transform: `scale(${crop.zoom})`,
  };
}

export function panPhotoCrop(
  crop: PhotoCrop,
  aspect: number,
  width: number,
  dx: number,
  dy: number,
): PhotoCrop {
  const height = width / 1.5;
  const overflowX = Math.max(width, height * aspect) * crop.zoom - width;
  const overflowY = Math.max(height, width / aspect) * crop.zoom - height;
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  return {
    ...crop,
    x: overflowX > 0 ? clamp(crop.x - dx / overflowX) : crop.x,
    y: overflowY > 0 ? clamp(crop.y - dy / overflowY) : crop.y,
  };
}

export type AchievementImage =
  TextImage | { mode: "photo"; path: string; name: string; crop?: PhotoCrop };
export type ImageInput =
  | TextImage
  | {
      mode: "photo";
      data: string;
      mime: string;
      name: string;
      crop?: PhotoCrop;
    };

export const TEXT_IMAGE_WIDTH = 900;
export const TEXT_IMAGE_HEIGHT = 600;

export function shortCopy(value: string, limit: number): string {
  const chars = Array.from(value.replace(/\s+/g, " ").trim());
  return chars.length > limit
    ? chars.slice(0, limit - 1).join("") + "…"
    : chars.join("");
}

export function textImage(
  title: string,
  text = "",
  color?: unknown,
): TextImage {
  // Normalize the retired color key before validating persisted images.
  if (color === "dustyPurple") color = "mauve";
  if (
    color !== undefined &&
    color !== "pink" &&
    color !== "blue" &&
    color !== "purple" &&
    color !== "mauve"
  )
    throw new Error("图片颜色须为 purple、pink、blue 或 mauve");
  return {
    mode: "text",
    title: shortCopy(title, 48),
    text: shortCopy(text, 80),
    ...(color !== undefined ? { color } : {}),
  };
}

export function textImageColor(image: TextImage, date: string): TextImageColor {
  // Preserve the appearance of legacy records without a saved color.
  const palette = Object.keys(TEXT_IMAGE_COLORS) as TextImageColor[];
  return (
    image.color ??
    palette[
      Array.from(date).reduce((sum, c) => sum + c.codePointAt(0)!, 0) %
        palette.length
    ]
  );
}

export function itemImage(item: WallItem): AchievementImage {
  return item.kind === "achievement"
    ? item.image.mode === "photo"
      ? item.image
      : textImage(item.title, item.note, item.image.color)
    : {
        ...textImage(
          `${item.cardKind === "streak" ? "连续" : "本年累计"} ${item.value} ${item.unit}`,
          "进行中 · 实时统计",
          item.color ?? orderedTextImageColor(0),
        ),
        habitName: shortCopy(item.habitName ?? item.habit, 32),
      };
}

// Lucide outline icon inner markup (24x24), drawn at the top of the centered layout.
const ICONS: Record<string, string> = {
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  flame:
    '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  "book-open":
    '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  mountain: '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  lightbulb:
    '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  music:
    '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  plane:
    '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  coffee:
    '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  "pen-line":
    '<path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z"/>',
  sprout:
    '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
  heart:
    '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  trophy:
    '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  camera:
    '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  "graduation-cap":
    '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  briefcase:
    '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
  coins:
    '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  film: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/>',
  "gamepad-2":
    '<line x1="6" x2="10" y1="11" y2="11"/><line x1="8" x2="8" y1="9" y2="13"/><line x1="15" x2="15.01" y1="12" y2="12"/><line x1="18" x2="18.01" y1="10" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.01.052-.014.106-.02.16-.033.394-.054.812-.054 1.25 0 1.634.178 3.25.756 4.646C3.794 15.584 4.609 17 6.002 17c1.22 0 2.3-.668 3.082-1.575.695-.804 1.697-1.425 2.916-1.425s2.221.621 2.916 1.425C15.698 16.332 16.778 17 17.998 17c1.393 0 2.208-1.416 2.618-2.354.578-1.396.756-3.012.756-4.646 0-.438-.02-.856-.054-1.25-.006-.054-.01-.108-.02-.16A4 4 0 0 0 17.32 5z"/>',
  "paw-print":
    '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
  cake: '<path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8"/><path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1"/><path d="M2 21h20"/><path d="M7 8v3"/><path d="M12 8v3"/><path d="M17 8v3"/><path d="M7 4h.01"/><path d="M12 4h.01"/><path d="M17 4h.01"/>',
  home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  waves:
    '<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>',
};

/** 按标题/备注内容挑图标,顺序即优先级;都不中时按文案哈希稳定挑一个。 */
const ICON_RULES: [RegExp, string][] = [
  [/连续|打卡/, "flame"],
  [/早睡|早起|睡觉|睡眠|失眠|熬夜|晚安/, "moon"],
  [/书|阅读|读书|小说|图书馆|book/i, "book-open"],
  [/学习|考试|课程|备考|单词|听力|口语|英语|成绩|听课|讲座/, "graduation-cap"],
  [/徒步|登山|爬山|露营|雪山|户外|自然|风景/, "mountain"],
  [/跑|公里|马拉松|健身|运动|游泳|骑行|瑜伽|跳绳|篮球|足球|羽毛/, "zap"],
  [/想法|创意|灵感|点子|原型|作品/, "lightbulb"],
  [/工作|加班|会议|汇报|述职|面试|简历|下班|入职|离职/, "briefcase"],
  [/存钱|攒钱|理财|记账|工资|基金|存款/, "coins"],
  [/音乐|歌曲|钢琴|吉他|演唱会|练琴/, "music"],
  [/电影|追剧|综艺|话剧|音乐剧|演出/, "film"],
  [/游戏|开黑|通关|电竞/, "gamepad-2"],
  [/旅行|机票|航班|飞行|出差|签证|高铁/, "plane"],
  [/海边|大海|冲浪|潜水|沙滩/, "waves"],
  [/咖啡|早餐|午餐|晚餐|做饭|烘焙|美食|餐厅/, "coffee"],
  [/日记|笔记|文章|博客|写作|手账/, "pen-line"],
  [/花|植物|成长|坚持/, "sprout"],
  [/朋友|家人|陪伴|聚会|爱|孩子|宝宝/, "heart"],
  [/比赛|冠军|获奖|证书|赢下/, "trophy"],
  [/生日|蛋糕|纪念日|礼物|周年/, "cake"],
  [/猫|狗|宠物|遛狗|撸猫/, "paw-print"],
  [/搬家|新家|装修|租房|买房|房子/, "home"],
  [/驾照|开车|提车|洗车|停车/, "car"],
  [/照片|摄影|拍照/, "camera"],
];

/** 关键词未命中时的兜底:同一文案哈希到同一图标,不同文案自然散开,且永不落星星。 */
function seededIconName(copy: string): string {
  const pool = Object.keys(ICONS).filter((name) => name !== "star");
  let hash = 0;
  for (const c of copy) hash = (hash * 31 + c.codePointAt(0)!) >>> 0;
  return pool[hash % pool.length];
}

function iconNameForCopy(copy: string): string {
  for (const [pattern, name] of ICON_RULES)
    if (pattern.test(copy)) return name;
  return seededIconName(copy);
}

/** 与文字图图标同一套规则,返回 lucide 图标名(供 IconChip 使用)。 */
export function iconNameFor(title: string, note = ""): string {
  return iconNameForCopy(`${title} ${note}`);
}

function iconFor(copy: string): string {
  return ICONS[iconNameForCopy(copy)];
}

// Fixed character budgets keep CJK and Latin copy within the same export geometry.
export function imageSvg(image: TextImage, date: string): string {
  const escape = (s: string) =>
    s.replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&apos;",
        })[c]!,
    );
  const wrap = (s: string, width: number, maxLines: number) => {
    const chars = Array.from(s);
    const cut = chars.slice(0, width * maxLines);
    const out: string[] = [];
    for (let i = 0; i < cut.length; i += width)
      out.push(cut.slice(i, i + width).join(""));
    if (chars.length > width * maxLines && out.length)
      out[out.length - 1] = Array.from(out[out.length - 1]).slice(0, -1).join("") + "…";
    return out;
  };
  const copy = textImage(image.title, image.text);
  const key = textImageColor(image, date);
  const color = TEXT_IMAGE_COLORS[key];
  const ink = {
    mauve: "#2f4a3c",
    purple: "#40305b",
    pink: "#243b5a",
    blue: "#243b5a",
  }[key];
  const cx = TEXT_IMAGE_WIDTH / 2;
  const isHabit = image.habitName !== undefined;
  const nameLines = isHabit ? wrap(shortCopy(image.habitName!, 32), 16, 2) : [];
  const titleLines = isHabit ? [copy.title] : wrap(copy.title, 11, 2);
  const titleSize = isHabit
    ? Math.min(64, Math.floor(780 / Math.max(1, Array.from(copy.title).length)))
    : 64;
  const noteLines = wrap(copy.text, 19, 2);
  const iconSize = isHabit ? 72 : 96;
  const iconGap = isHabit ? 20 : 28;
  // Keep habit names separate so truncation can never hide or split the statistic.
  const nameHeight = nameLines.length ? nameLines.length * 56 + 12 : 0;
  const blocks = [iconSize, iconGap, nameHeight, titleLines.length * 84];
  if (noteLines.length) blocks.push(24, noteLines.length * 56);
  blocks.push(44, 44);
  let y = (TEXT_IMAGE_HEIGHT - blocks.reduce((sum, h) => sum + h, 0)) / 2;
  const parts: string[] = [
    `<g transform="translate(${cx} ${y + iconSize / 2}) scale(${iconSize / 24}) translate(-12 -12)" fill="none" stroke="${ink}" stroke-opacity="0.85" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${iconFor(`${copy.title} ${copy.text}${isHabit ? ` ${image.habitName}` : ""}`)}</g>`,
  ];
  y += iconSize + iconGap;
  for (const line of nameLines) {
    parts.push(
      `<text x="${cx}" y="${y + 44}" text-anchor="middle" font-size="44" font-weight="500" fill="${ink}" fill-opacity="0.85">${escape(line)}</text>`,
    );
    y += 56;
  }
  if (nameLines.length) y += 12;
  for (const line of titleLines) {
    parts.push(
      `<text x="${cx}" y="${y + 64}" text-anchor="middle" font-size="${titleSize}" font-weight="700" fill="${ink}">${escape(line)}</text>`,
    );
    y += 84;
  }
  if (noteLines.length) {
    y += 24;
    for (const line of noteLines) {
      parts.push(
        `<text x="${cx}" y="${y + 40}" text-anchor="middle" font-size="40" fill="${ink}" fill-opacity="0.75">${escape(line)}</text>`,
      );
      y += 56;
    }
  }
  y += 44;
  parts.push(
    `<text x="${cx}" y="${y + 32}" text-anchor="middle" font-size="32" fill="${ink}" fill-opacity="0.55">${escape(date.replaceAll("-", "."))} · 成就</text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${TEXT_IMAGE_WIDTH}" height="${TEXT_IMAGE_HEIGHT}" viewBox="0 0 ${TEXT_IMAGE_WIDTH} ${TEXT_IMAGE_HEIGHT}"><rect width="100%" height="100%" fill="${color}"/><g font-family="sans-serif">${parts.join("")}</g></svg>`;
}

export function imageUrl(image: AchievementImage, date: string): string {
  return image.mode === "photo"
    ? `/api/attachments?path=${encodeURIComponent(image.path)}`
    : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(imageSvg(image, date))}`;
}

export async function downloadImage(
  image: AchievementImage,
  date: string,
): Promise<void> {
  let blob: Blob;
  if (image.mode === "photo") {
    const response = await fetch(imageUrl(image, date));
    if (
      !response.ok ||
      !response.headers.get("content-type")?.startsWith("image/")
    )
      throw new Error("下载失败，请重新登录后重试");
    blob = await response.blob();
  } else {
    await document.fonts.ready;
    const img = new Image();
    img.src = imageUrl(image, date);
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = TEXT_IMAGE_WIDTH;
    canvas.height = TEXT_IMAGE_HEIGHT;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器不支持图片导出");
    context.drawImage(img, 0, 0);
    blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("图片导出失败"))),
        "image/png",
      ),
    );
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download =
    image.mode === "photo" ? image.name : `achievement-${date}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
