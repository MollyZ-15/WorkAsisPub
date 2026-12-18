import {
  Home,
  List,
  Star,
  LibraryBig,
  Settings,
  NotebookPen,
  LayoutDashboard,
  type LucideIcon,
} from "lucide-react";
import { WORK_ROOT, type Mode } from "@/lib/mode";

export type NavItem = { href: string; label: string; icon: LucideIcon };

/**
 * 导航项按模式取用。侧栏与底部页签共用这一份定义，不各自维护。
 *
 * 工作模式只列工作侧真实存在的落点：图书馆、日记、时光轴、成就墙都是生活专属，
 * 在这里出现就等于把生活内容带进工作界面（设计文档 §5）。
 */
const LIFE_NAV: NavItem[] = [
  { href: "/", label: "仪表盘", icon: Home },
  { href: "/taskbook", label: "任务书", icon: List },
  { href: "/timeline", label: "时光轴", icon: NotebookPen },
  { href: "/achievements", label: "成就墙", icon: Star },
  { href: "/library", label: "图书馆", icon: LibraryBig },
  { href: "/settings", label: "设置", icon: Settings },
];

/**
 * 「任务书」两个模式同名但不同页；「设置」两边内容同一份、地址各在自己域内。
 *
 * 每一项都必须落在本域：模式由 pathname 推导（lib/mode.ts），跨域的落点会让
 * 点击本身变成一次「切模式」——工作导航里的设置曾指向生活的 /settings，
 * 点一下导航就整排换成生活那套。
 *
 * work 与生活同构(work-life-parity D3),只少三样:图书馆、日记、习惯打卡;
 * 时光轴两域都有:life 看日记与复盘,work 只看周/月/年复盘(P2 起)。
 */
const WORK_NAV: NavItem[] = [
  { href: WORK_ROOT, label: "工作台", icon: LayoutDashboard },
  { href: `${WORK_ROOT}/taskbook`, label: "任务书", icon: List },
  { href: `${WORK_ROOT}/knowledge`, label: "知识库", icon: LibraryBig },
  { href: `${WORK_ROOT}/timeline`, label: "时光轴", icon: NotebookPen },
  { href: `${WORK_ROOT}/achievements`, label: "成就墙", icon: Star },
  { href: `${WORK_ROOT}/settings`, label: "设置", icon: Settings },
];

const NAV_BY_MODE: Record<Mode, NavItem[]> = { life: LIFE_NAV, work: WORK_NAV };

export function navItemsFor(mode: Mode): NavItem[] {
  return NAV_BY_MODE[mode];
}

/**
 * 模式首页（`/` 与 `/work`）只在自身路径上高亮——否则 `/work/taskbook` 会把
 * 工作台一起点亮。其余项按前缀匹配，子路由归到父项上。
 */
const HOME_HREFS = new Set(["/", WORK_ROOT]);

export function isNavActive(pathname: string, href: string): boolean {
  if (href === "/taskbook") return ["/taskbook", "/goals", "/habits"].some(route => pathname === route || pathname.startsWith(`${route}/`));
  if (href === `${WORK_ROOT}/taskbook`) return [`${WORK_ROOT}/taskbook`, `${WORK_ROOT}/goals`].some(route => pathname === route || pathname.startsWith(`${route}/`));
  if (href === "/timeline" && ["/diary", "/review"].includes(pathname)) return true;
  if (HOME_HREFS.has(href)) return pathname === href || pathname === `${href}/`;
  return pathname.startsWith(href);
}
