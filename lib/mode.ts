/**
 * Life / Work 两个主模式。
 *
 * 模式由地址承载（见 openspec/changes/add-work-mode-foundation/design.md D1）：
 * 工作域是 /work 及其子路径，其余路径属于生活域。这样服务端首帧渲染与地址天然一致，
 * 不会出现「按默认模式渲染、首帧闪出另一域内容」的错配，也免费获得刷新不丢与可深链。
 *
 * 当前模式只有这一个来源。别处不要另存一份全局状态。
 */

export type Mode = "life" | "work";

/**
 * 跨域实体的归属（spec work-mode/domain-isolation）。
 *
 * 取值刻意与 `Mode` 共用同一套：归属说的就是「这条数据属于哪个模式」，
 * 两份枚举迟早会漂移，所以直接从 `Mode` 派生。归属**不可从内容重算**——
 * 它由产生该数据的入口决定，落盘后不随正文变化（见 design.md D2）。
 */
export type Domain = Mode;

/** 工作域根路径。 */
export const WORK_ROOT = "/work";

export function isMode(value: unknown): value is Mode {
  return value === "life" || value === "work";
}

/**
 * 归属取值校验。
 *
 * 读盘时**不要**用「非法就报错」：归属缺省即 Life（design.md D3，引入归属前
 * 的数据全属 Life），所以读取方一律「合法则用、否则回落 life」，见 `readDomain`。
 */
export function isDomain(value: unknown): value is Domain {
  return isMode(value);
}

/** 缺省归属：引入归属之前写入的记录，以及未标注的记录，都是 Life。 */
export const DEFAULT_DOMAIN: Domain = "life";

/** 读盘用的宽容解析：任何非法/缺失取值都回落 Life，不抛错。 */
export function readDomain(value: unknown): Domain {
  return isDomain(value) ? value : DEFAULT_DOMAIN;
}

/** 归属筛选：只看某一域，或看跨域全貌。 */
export type DomainFilter = Domain | "all";

/**
 * 解析请求里传来的归属筛选值（查询参数或请求体字段）。
 *
 * 缺省为 **Life 而不是「全部」**：没显式表态的调用方都来自生活侧，
 * 缺省把工作侧内容漏出去才是事故。工作侧入口必须显式传 `work`。
 * 非法取值返回 `null`，由调用方报 400。
 */
export function parseDomainFilter(raw: unknown): DomainFilter | null {
  if (raw === null || raw === undefined || raw === "") return DEFAULT_DOMAIN;
  return raw === "all" || isDomain(raw) ? raw : null;
}

/**
 * 「全部显示」开关与当前模式合成的归属筛选：默认只看当前模式的条目，开了才跨域。
 *
 * 只是**视图**开关，不改任何数据的归属——切回默认即恢复分流。
 *
 * 放在这里是因为客户端要算它（成就墙页面是 Client Component），而
 * `lib/achievements/view.ts` 会连带拉进 better-sqlite3 与 sharp，
 * 客户端碰不得（见 tests/achievements/client-boundary.test.ts）。
 */
export function wallDomain(showAll: boolean, mode: Mode): DomainFilter {
  return showAll ? "all" : mode;
}

/**
 * 由地址推导当前模式——模式的唯一来源。
 *
 * 注意前缀陷阱：`/workshop` 属于生活域，只有 `/work` 本身与 `/work/...` 才是工作域。
 */
export function modeFromPathname(pathname: string): Mode {
  return pathname === WORK_ROOT || pathname.startsWith(`${WORK_ROOT}/`)
    ? "work"
    : "life";
}

/** 某个模式的主页，也是模式切换控件的落点。 */
export function modeHome(mode: Mode): string {
  return mode === "work" ? WORK_ROOT : "/";
}

/**
 * 拼本域内的绝对路径：modePath("life", "/goals") === "/goals"，
 * modePath("work", "/goals") === "/work/goals"。
 * 直接 `${modeHome(mode)}/goals` 在 life 下会得到 "//goals"——别那么写。
 */
export function modePath(mode: Mode, path: `/${string}`): string {
  const home = modeHome(mode);
  return home === "/" ? path : `${home}${path}`;
}
