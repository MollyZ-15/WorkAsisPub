import type { ReviewData } from "./data";

/** 日记的相对日期只对原记录当天成立，不能原样进入周期复盘。 */
export function hasDiaryRelativeDay(text: string): boolean {
  return /今天|昨天|明天|前天|后天|今晚|昨晚|明晚|今早|今晨|昨日|今日|明日(?!之星)/.test(text);
}

/** 长段照抄日记会保留日页结构；短句和本人判断不因此被强行改写。 */
export function copiesLongDiaryPassage(text: string, data: ReviewData): boolean {
  const normalize = (value: string) => value.replace(/[\s\p{P}\p{S}]/gu, "");
  const result = normalize(text);
  return data.notes.some(note => {
    const source = normalize(note.text);
    for (let i = 0; i + 40 <= source.length; i++) {
      if (result.includes(source.slice(i, i + 40))) return true;
    }
    return false;
  });
}

export function reviewWritingRules(data: ReviewData): string {
  const period = { week: "本周", month: "本月", year: "本年" }[data.kind];
  return `周期复盘写作约束（适用于当前小节，优先于模板中保留原话的要求）：
- 回顾区间为 ${data.from} 至 ${data.to}，叙述视角是${period}结束后回看。小记日期是事件的时间锚点，不是生成当天；小记中的今天、昨天、明天、今晚、昨晚等必须依据该条记录日期改成具体日期、周几或直接省略时间，正文不使用这些相对日表达，也不机械地逐句替换成“${period}”或逐条添加日期。一般直接省略时间即可，只在读者需要区分时间时标日期。没有证据不能猜周末或完成时间。
- 保留本人的判断与自然语气，重新组织句子，不拼贴日记原句。一次只说一件事，不把工作、看病和家务强行连在一起；不额外添加语气词或编造感受。
- 同一件事的多天记录合并，以本期最终状态为主；高光每项通常一至两句，保留结果和一个有依据的个人判断，不罗列中途完成比例、日期流水和重复评价。日记高光不是必须全部进入周期高光。
- 改写示例（只学方法，不当成本期事实）：小记“周二完成一半，周四草稿差不多，周六剪完视频啦！比前两个节奏好多了”→“视频剪完啦，这次的节奏比前两次更好一些。”；小记“今天洗狗、寄快递、打游戏、补牙”→分类各写相关的事，不整串搬进同一条高光，也不添加“家务游戏两不误”这类点评。给妈妈打电话直接写“和妈妈通了电话”，不写“完成关心任务”。
- 一件事主要出现一次：高光已写的事不在分类总结换句话再写。输出分类总结前逐项对照已写高光，已经写过的事情直接删去，不以换分类或补日期的方式再次出现。不要为了覆盖所有资料而凑满分类。明确的下期意愿只放下期想法，写具体想调整什么，不再复述整段问题。无明确意愿不新增任务。`;
}
