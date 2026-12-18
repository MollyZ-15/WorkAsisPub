import catalogData from "@/public/travel/catalog.json";
import type { Region } from "./types";
export const catalog: Region[] = catalogData;
export const regionsById = new Map(catalog.map((r) => [r.id, r]));

/**
 * 繁体→简体。目录名来自 Natural Earth,有「拉普蘭區」这类繁体写法,输入简体必须也能命中。
 * 不用手写表(会漏字):取 OpenCC 的 TSCharacters 单字表,与目录里真实出现的汉字取交集。
 * 重新生成:`npm pack opencc-js`,读 dist/esm-lib/dict/TSCharacters.js(纯文本,`繁 简|...`)。
 */
const TRADITIONAL: Record<string, string> = {
  維: "维",
  爾: "尔",
  區: "区",
  黃: "黄",
  圖: "图",
  內: "内",
  肅: "肃",
  縣: "县",
  亞: "亚",
  薩: "萨",
  盧: "卢",
  納: "纳",
  齊: "齐",
  濟: "济",
  舊: "旧",
  庫: "库",
  萊: "莱",
  達: "达",
  諾: "诺",
  奧: "奥",
  倫: "伦",
  蘭: "兰",
  雲: "云",
  魯: "鲁",
  紐: "纽",
  欽: "钦",
  貝: "贝",
  鎮: "镇",
  羅: "罗",
  韋: "韦",
  門: "门",
  茲: "兹",
  馬: "马",
  賽: "赛",
  龍: "龙",
  遼: "辽",
  寧: "宁",
  澤: "泽",
  蘇: "苏",
  廣: "广",
  壯: "壮",
  東: "东",
  藍: "蓝",
  專: "专",
  熱: "热",
  窩: "窝",
  聖: "圣",
  傑: "杰",
  灣: "湾",
  憲: "宪",
  揚: "扬",
  島: "岛",
  岡: "冈",
  賀: "贺",
  長: "长",
  宮: "宫",
  愛: "爱",
  鳥: "鸟",
  葉: "叶",
  烏: "乌",
  漢: "汉",
  實: "实",
  約: "约",
  國: "国",
  沖: "冲",
  邊: "边",
  環: "环",
  霧: "雾",
  誕: "诞",
  贊: "赞",
  凱: "凯",
  錫: "锡",
  勞: "劳",
  慶: "庆",
  貴: "贵",
  陝: "陕",
  靈: "灵",
  頓: "顿",
  蓋: "盖",
  會: "会",
  訥: "讷",
  別: "别",
  賈: "贾",
};
/** NFKD 拆不出基字母的特殊字母 */
const LETTERS: Record<string, string> = {
  ø: "o",
  ł: "l",
  đ: "d",
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ı: "i",
  þ: "th",
  ð: "d",
};

/**
 * 折叠变音符、大小写、竖线/连字符等分隔符与繁简差异。
 * Natural Earth 的 english 与 name_alt 用不同变音形式(如 Sirnak / Şırnak),
 * 不折叠就会出现「数据库里有、搜不到」。
 */
export function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .replace(/[^\x00-\x7f]/g, (c) => TRADITIONAL[c] ?? LETTERS[c] ?? c)
    .trim();
}

// 7 条无名的争议区(ATA+99? 等)不进索引:它们无法被搜索,出现在建议里只是一行空白
/** 目录只索引一次:省/州名与全部别名(含英文名、国名、国家码、ISO 编码) */
const index = catalog.filter((region) => region.name.trim().length > 1).map((region) => ({
  region,
  name: fold(region.name),
  words: [
    ...new Set(
      [region.english, region.countryName, region.country, region.id, ...region.aliases]
        .map(fold)
        .flatMap((text) => text.split(" "))
        .filter(Boolean),
    ),
  ],
}));

/** 名称命中:全等 > 前缀 > 包含 */
function nameHit(name: string, term: string): number {
  if (name === term) return 100;
  if (name.startsWith(term)) return 80;
  return name.includes(term) ? 60 : 0;
}
/** 别名命中:整词全等 > 整词前缀 > 词内包含 */
function aliasHit(words: string[], term: string): number {
  if (words.includes(term)) return 50;
  if (words.some((w) => w.startsWith(term))) return 40;
  return words.some((w) => w.includes(term)) ? 20 : 0;
}

/**
 * 词首/词尾锚定的重合长度。译名差异总是同头或同尾(伊斯坦布尔/伊斯坦堡、佛罗伦萨/佛罗伦斯),
 * 而中间撞车的不能算相近:malaga 与 kgalagadi 的公共子串是 alaga,却毫无关系。
 */
function affix(text: string, word: string): number {
  const max = Math.min(text.length, word.length);
  let head = 0;
  while (head < max && text[head] === word[head]) head++;
  let tail = 0;
  while (tail < max - head && text[text.length - 1 - tail] === word[word.length - 1 - tail]) tail++;
  return Math.max(head, tail);
}

const byScore = (
  a: { region: Region; score: number },
  b: { region: Region; score: number },
) =>
  b.score - a.score ||
  a.region.country.localeCompare(b.region.country) ||
  a.region.name.localeCompare(b.region.name, "zh");

/** 严格搜索:每个词都要命中,按相关度排序(目录顺序会让「土耳其」这类命中挑不到目标) */
export function searchRegions(query: string): Region[] {
  const terms = fold(query).split(" ").filter(Boolean);
  if (!terms.length) return [];
  const scored: Array<{ region: Region; score: number }> = [];
  for (const entry of index) {
    let score = 0;
    for (const term of terms) {
      const value = Math.max(nameHit(entry.name, term), aliasHit(entry.words, term));
      if (!value) {
        score = 0;
        break;
      }
      score += value;
    }
    if (score) scored.push({ region: entry.region, score });
  }
  return scored.sort(byScore).slice(0, 30).map((s) => s.region);
}

/**
 * 严格命中太少时的相近建议(译名差异如 伊斯坦布尔→伊斯坦堡省)。
 * 只作人工确认的候选,不并入 searchRegions:AI 抽取依赖它的严格语义。
 */
export function suggestRegions(query: string, limit = 5): Region[] {
  const text = fold(query).replace(/ /g, "");
  if (text.length < 3) return [];
  const scored: Array<{ region: Region; score: number }> = [];
  for (const entry of index) {
    let score = affix(text, entry.name);
    let short = Math.min(text.length, entry.name.length);
    for (const word of entry.words) {
      const hit = affix(text, word);
      if (hit > score) {
        score = hit;
        short = Math.min(text.length, word.length);
      }
    }
    // 至少 3 个字重合,且要占较短那方的大半——整数比较,避开浮点边界
    if (score >= 3 && score * 5 >= short * 3) scored.push({ region: entry.region, score });
  }
  return scored.sort(byScore).slice(0, limit).map((s) => s.region);
}
