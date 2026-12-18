/**
 * 跨域实体的 vault 存储根（spec: docs/superpowers/plans/2026-10-08-work-life-parity.md D1）。
 *
 * life → `Personal/`（历史数据原地不动）；work → `Work/`。
 * 只有「两域共用的能力」才走这里按域求值；life-only 的存储（habits.json、
 * quantities.json、Daily/、Library 等）继续写死原路径，不经过本模块。
 *
 * 纯函数、无 node 依赖——客户端组件也可引用（如按域拼链接）。
 */

import type { Domain } from "./mode";

export function dataRoot(domain: Domain): string {
  return domain === "work" ? "Work" : "Personal";
}

export function taskbookRel(domain: Domain): string {
  return `${dataRoot(domain)}/taskbook.json`;
}

export function goalsRoot(domain: Domain): string {
  return `${dataRoot(domain)}/Goals`;
}

export function taskbookSetupRoot(domain: Domain): string {
  return `${dataRoot(domain)}/TaskbookSetup`;
}

export function reviewsRoot(domain: Domain): string {
  return `${dataRoot(domain)}/Reviews`;
}

/** 目标 rel 的合法性校验（API 入参用），与 dataRoot 同域。 */
export function goalRelPattern(domain: Domain): RegExp {
  return new RegExp(
    `^${dataRoot(domain)}/Goals/\\d{4}/[^/\\\\\\x00-\\x1f\\x7f]+\\.md$`,
  );
}

/** 任一域的目标 rel（「是不是目标」的判断，如随记链接剥离/保留）。 */
export const ANY_GOAL_REL = /^(?:Personal|Work)\/Goals\/\d{4}\/[^/\\\x00-\x1f\x7f]+\.md$/;
/** 任一域目标 rel 的前缀匹配（target 列表筛选用）。 */
export const ANY_GOAL_LINK = /^(?:Personal|Work)\/Goals\//;
