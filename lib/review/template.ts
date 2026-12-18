import { VaultStore } from "@/lib/vault/store";
import type { Domain } from "@/lib/mode";
import type { ReviewKind } from "./period";

/**
 * 复盘模板(spec §4.6):存 vault Templates/,用户可自由增删小节,
 * 下次生成按新模板。小节正文用指令占位:
 * - `{{data}}`        数据区:统计引擎自动填
 * - `{{ai:提示词}}`   AI 预写段落
 * - `{{manual:提示}}` 手写区留空提示
 */

export type { ReviewKind } from "./period";

/**
 * 模板按域分文件(work-life-parity D8):work 用「工作*复盘模板.md」,
 * 种子不提打卡/小记等生活概念;两域模板都由用户自由改,应用不覆盖。
 */
export function templateRel(kind: ReviewKind, domain: Domain = "life"): string {
  if (domain === "work") {
    return kind === "week"
      ? "Templates/工作周复盘模板.md"
      : kind === "month"
        ? "Templates/工作月复盘模板.md"
        : "Templates/工作年复盘模板.md";
  }
  return kind === "week"
    ? "Templates/周复盘模板.md"
    : kind === "month"
      ? "Templates/月复盘模板.md"
      : "Templates/年复盘模板.md";
}

const WORK_WEEK_TEMPLATE_SEED = `# {{id}} 工作周复盘

## 本周进展
{{ai:按当前目标分类（{{goal_categories}}）逐类总结本周工作进展。每类写成「**分类名**」独占一行,下面用 1. 2. 3. 列这一类的几件事;没有进展的目标类整类跳过}}

## 下周重点
{{ai:只整理已有计划或记录中明确的下周优先事项,有依据才写,不重复后面的手写计划、不自动新增任务}}

## 阻塞与等待
{{manual:记录卡住的事、在等谁的回复}}

## 下周想做的事
{{manual:列出下周想做的 1-3 件事}}
`;

const WORK_MONTH_TEMPLATE_SEED = `# {{id}} 工作月复盘

## 本月进展
{{ai:按当前目标分类（{{goal_categories}}）逐类总结本月工作进展与里程碑。每类写成「**分类名**」独占一行,下面用 1. 2. 3. 列这一类的几件事;没有进展的目标类整类跳过}}

## 下月重点
{{ai:只整理已有计划或记录中明确的下月优先事项,有依据才写,不重复后面的手写计划、不自动新增任务}}

## 阻塞与等待
{{manual:记录卡住的事、在等谁的回复}}

## 下月想做的事
{{manual:列出下月想做的 1-3 件事}}
`;

const WORK_YEAR_TEMPLATE_SEED = `# {{id}} 工作年复盘

## 本年进展
{{ai:按当前目标分类（{{goal_categories}}）逐类总结本年工作,关注长期变化与成果。每类写成「**分类名**」独占一行,下面用 1. 2. 3. 列这一类的几件事;没有内容的目标类整类跳过}}

## 明年展望
{{ai:只整理已有记录明确支持的明年工作方向,有依据才写、不自动新增任务}}

## 明年想做的事
{{manual:列出明年想做的 1-3 件事}}
`;

const WEEK_TEMPLATE_SEED = `# {{id}} 周复盘

## 本周高光时刻
{{ai:从小记、打卡和本期实际进展中,挑出本周最值得记的 2-4 件事,按事情维度列 1. 2. 3.,用第一人称重写为周期回顾,每件一至两句保留结果和本人的判断,不摘抄整段小记、不照搬今天等相对日期,不额外拔高;事情少可以少写}}

## 本周总结
{{ai:按当前目标分类（{{goal_categories}}）逐类补充本周回顾,高光已讲过的事不重讲,只补其他事或新的细节与感受。每类写成「**分类名**」独占一行,下面用 1. 2. 3. 列这一类的几件事;本周没有内容的目标类整类跳过;无法归入任何目标的归入「生活」}}

## 下周想法
{{ai:只整理本人小记中明确提到的下期意愿或调整,不重复高光、不自动追低打卡率;没有就不写正文}}

## 感恩
{{manual:写下本周值得感恩的人或事}}

## 下周想做的事
{{manual:列出下周想做的 1-3 件事}}
`;

const MONTH_TEMPLATE_SEED = `# {{id}} 月复盘

## 本月高光时刻
{{ai:从小记、打卡和本期实际进展中,挑出本月最值得记的 3-5 件事,按事情维度列 1. 2. 3.,用第一人称重写为周期回顾,每件一至两句保留结果和本人的判断,不摘抄整段小记、不照搬今天等相对日期,不额外拔高;事情少可以少写}}

## 本月总结
{{ai:按当前目标分类（{{goal_categories}}）逐类补充本月回顾,合并跨周重复事件,高光已讲过的事不重讲,侧重本月变化。每类写成「**分类名**」独占一行,下面用 1. 2. 3. 列这一类的几件事;本月没有内容的目标类整类跳过;无法归入任何目标的归入「生活」}}

## 下月想法
{{ai:只整理本人小记中明确提到的下期意愿或调整,不重复高光、不自动追低打卡率;没有就不写正文}}

## 感恩
{{manual:写下本月值得感恩的人或事}}

## 下月想做的事
{{manual:列出下月想做的 1-3 件事}}
`;

const YEAR_TEMPLATE_SEED = `# {{id}} 年复盘

## 本年高光时刻
{{ai:从全年数据区的小记摘录、打卡与目标达成中,挑出本年最值得记的几件事,按事情维度列 1. 2. 3.,用第一人称重写为周期回顾,每件一至两句保留结果和本人的判断,不摘抄整段小记、不照搬今天等相对日期,不额外拔高;事情少可以少写}}

## 本年总结
{{ai:按当前目标分类（{{goal_categories}}）逐类补充本年回顾,合并跨月重复事件,高光已讲过的事不重讲,关注有记录支持的长期变化。每类写成「**分类名**」独占一行,下面用 1. 2. 3. 列这一类的几件事;本年没有内容的目标类整类跳过;无法归入任何目标的归入「生活」}}

## 明年想法
{{ai:只整理本人明确提过的明年意愿或方向,不编造计划、不重复高光;没有就不写正文}}

## 感恩
{{manual:写下本年值得感恩的人或事}}

## 明年想做的事
{{manual:列出明年想做的 1-3 件事}}
`;

/** 默认模板；仅首次创建或显式升级时使用，不覆盖用户文件。 */
export function defaultReviewTemplate(kind: ReviewKind, domain: Domain = "life"): string {
  return domain === "work"
    ? (kind === "week" ? WORK_WEEK_TEMPLATE_SEED : kind === "month" ? WORK_MONTH_TEMPLATE_SEED : WORK_YEAR_TEMPLATE_SEED)
    : (kind === "week" ? WEEK_TEMPLATE_SEED : kind === "month" ? MONTH_TEMPLATE_SEED : YEAR_TEMPLATE_SEED);
}

/** 读模板;缺失时用默认模板落盘(用户随后可自由改)。 */
export async function readTemplate(
  store: VaultStore,
  kind: ReviewKind,
  id: string,
  domain: Domain = "life"
): Promise<string> {
  const rel = templateRel(kind, domain);
  const seed = defaultReviewTemplate(kind, domain);
  await store.createIfMissing(rel, seed);
  return store.readFile(rel);
}

/** 改模板(用户自由增删小节)。 */
export async function writeTemplate(
  store: VaultStore,
  kind: ReviewKind,
  content: string,
  domain: Domain = "life"
): Promise<void> {
  if (content.trim() === "") throw new Error("模板内容不能为空");
  await store.updateText(templateRel(kind, domain), () =>
    content.endsWith("\n") ? content : `${content}\n`
  );
}
