import type { Domain, DomainFilter } from "../mode";
import type { VaultStore } from "../vault/store";
import {
  listAchievements,
  type Achievement,
  type AchievementType,
} from "./achievements";
import { derivedCards, isRepresentativeValue, type DerivedCard } from "./derived";
import { orderedTextImageColor, type TextImageColor } from "./image";

/** 成就墙卡片：落盘成就 + 派生统计卡（活卡）的统一视图。 */
export type WallItem =
  | ({ kind: "achievement" } & Achievement)
  | ({
      kind: "derived";
      cardKind: DerivedCard["kind"];
      color?: TextImageColor;
      /**
       * 派生卡由生活侧的习惯定义算出（`readHabitDefs`），因此恒为 life。
       * 工作侧将来若有自己的统计卡，在这里给出各自归属。
       */
      domain: Domain;
    } & Omit<DerivedCard, "kind">);

/** 类型筛选取值：落盘成就的 type 或派生卡的 kind。 */
export type WallTypeFilter = AchievementType | DerivedCard["kind"];

export interface WallFilter {
  /** YYYY-MM-DD，闭区间；缺省不限 */
  from?: string;
  to?: string;
  type?: WallTypeFilter;
  /**
   * 归属筛选：某个域只看该域，`"all"` 看跨域全貌。
   * **缺省不过滤**——`wallView` 是纯投影，不替调用方决定「当前是哪个模式」，
   * 那个判断属于入口（路由/接口）。
   */
  domain?: Domain | "all";
  /**
   * `"home"` 时只保留有代表性的派生卡（见 `isRepresentativeValue`）；
   * 缺省为成就墙的完整视图。
   */
  scope?: "home";
}

export function isWallTypeFilter(s: string): s is WallTypeFilter {
  return (
    s === "manual" ||
    s === "goal" ||
    s === "ai" ||
    s === "streak" ||
    s === "count"
  );
}

function inRange(date: string, filter: WallFilter): boolean {
  if (filter.from !== undefined && date < filter.from) return false;
  if (filter.to !== undefined && date > filter.to) return false;
  return true;
}

/** 墙内容与被归属挡掉的条数——同一个「全部显示」入口要用到后者。 */
export interface WallViewResult {
  items: WallItem[];
  /** 仅因归属不匹配而未出现的条数；筛选为 `"all"` 或未筛选时恒为 0。 */
  hiddenByDomain: number;
}

function domainMatches(domain: Domain, filter: WallFilter): boolean {
  return filter.domain === undefined || filter.domain === "all" || filter.domain === domain;
}

/**
 * 成就墙展示落盘成就和实时统计卡。
 */
export async function wallView(
  store: VaultStore,
  dbPath: string,
  today: string,
  filter: WallFilter = {},
): Promise<WallItem[]> {
  return (await wallViewDetailed(store, dbPath, today, filter)).items;
}

/**
 * 同 `wallView`，另外报出「有多少条只是因为归属不同而没显示」。
 *
 * 默认按模式分流时，界面需要这句说明，否则用户会以为工作侧的东西丢了。
 * 只扫一遍数据：`wallView` 就是它的薄包装。
 */
export async function wallViewDetailed(
  store: VaultStore,
  dbPath: string,
  today: string,
  filter: WallFilter = {},
): Promise<WallViewResult> {
  const [{ achievements }, derived] = await Promise.all([listAchievements(store), derivedCards(store, dbPath, today)]);

  const items: WallItem[] = [];
  let hiddenByDomain = 0;
  for (const [index, card] of derived.entries()) {
    if (filter.type !== undefined && card.kind !== filter.type) continue;
    if (
      filter.scope === "home" &&
      !isRepresentativeValue(card.value, card.unit)
    )
      continue;
    if (!inRange(card.date, filter)) continue;
    const { kind: cardKind, ...rest } = card;
    const item: WallItem = { kind: "derived", cardKind, ...rest, domain: "life", color: orderedTextImageColor(index) };
    // 类型/范围已过筛，这里只剩归属：数出来但不显示。
    if (!domainMatches(item.domain, filter)) {
      hiddenByDomain += 1;
      continue;
    }
    items.push(item);
  }
  for (const a of achievements) {
    const type = a.milestone && a.milestone.kind !== "percent" ? a.milestone.kind : a.type;
    if (filter.type !== undefined && type !== filter.type) continue;
    if (!inRange(a.date, filter)) continue;
    if (!domainMatches(a.domain, filter)) {
      hiddenByDomain += 1;
      continue;
    }
    items.push({ kind: "achievement", ...a });
  }

  // 派生活卡(date=today)优先于同日落盘成就
  items.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.kind === b.kind ? 0 : a.kind === "derived" ? -1 : 1;
  });
  return { items, hiddenByDomain };
}
