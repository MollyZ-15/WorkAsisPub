"use client";

import { useEffect, type RefObject } from "react";

/**
 * 冒险池外层包裹使用 `md:top-6`。
 */
export const railStickyGap = 24;

/**
 * 把 rail 的高度钉在「视口 − 它上面的页头 − 吸顶留白」，写进元素上的 `--rail-h`。
 *
 * 写死 `calc(100dvh - 3rem)` 只减了 sticky 自己的间距，没减页头那 ~150px——窗口一矮
 * （非全屏）rail 的底边就掉到折叠线以下；而指针停在 rail 上滚滚轮时，内层列表的
 * `overscroll-contain` 又把翻页拦下，最下面那截就再也够不着。页头高度随断点变
 * （移动端没有副标题、标题可能折行），所以量一次，而不是写死一个数字。
 *
 * 量的是「第一个不被吸顶位移的祖先」：rail 的吸顶包裹(或 rail 自己)一旦卡住,
 * 它和它里面的元素 rect.top 都不再随滚动变化,只有爬到 sticky 祖先之上,量到的
 * 文档位置才稳定。被量的祖先必须和 rail 自然顶部齐平(网格无 padding 即可)。
 * 页面从窄屏切到宽屏、或反过来，`resize` 会重量一次。
 *
 * 挂载那一刻量到的也不是终值：rail 上面的「加载中…」「读不出来的项目页」这些提示是数据
 * 到位之后才铺开或收起的，页头会跟着变高变矮。所以在 `body` 上再挂一个 `ResizeObserver`
 * 重量。写进去的值一样就不写——否则量高度 → 改高度 → 再触发 observer 会一直转下去。
 */
export function useViewportFitHeight(ref: RefObject<HTMLElement | null>, enabled = true) {
  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;
    const apply = () => {
      // 吸顶元素「卡住」后,它自身和后代都停在视口顶、rect.top 不再随滚动变化,
      // rect.top + scrollY 会把已滚过的距离重复计入,rail 被压到 240px 下限
      // (2026-10-29:滚过吸顶点后点目标,详情撑高 body 触发重算,左栏塌陷且不回弹)。
      // 所以向上爬过所有 sticky 祖先,量第一个不被吸顶位移的容器——它和 rail
      // 的自然顶部齐平(网格无 padding、rail 是首行首个子项),文档位置才稳定。
      let anchor = element.parentElement ?? element;
      for (let node: HTMLElement | null = anchor; node && node !== document.body; node = node.parentElement) {
        if (getComputedStyle(node).position === "sticky") {
          anchor = node.parentElement ?? anchor;
        }
      }
      const top = anchor.getBoundingClientRect().top + window.scrollY;
      const room = document.documentElement.clientHeight - top - railStickyGap;
      const next = `${Math.max(240, room)}px`;
      if (element.style.getPropertyValue("--rail-h") !== next) {
        element.style.setProperty("--rail-h", next);
      }
    };
    apply();
    window.addEventListener("resize", apply);
    const observer = new ResizeObserver(apply);
    observer.observe(document.body);
    return () => {
      window.removeEventListener("resize", apply);
      observer.disconnect();
      element.style.removeProperty("--rail-h");
    };
  }, [ref, enabled]);
}
