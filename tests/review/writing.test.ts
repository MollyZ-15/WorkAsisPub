import { describe, expect, it } from "vitest";
import { copiesLongDiaryPassage, hasDiaryRelativeDay } from "@/lib/review/writing";
import type { ReviewData } from "@/lib/review/data";

describe("周期复盘写作检查", () => {
  it("跨模型分块后识别日记相对日期，但允许本周及日常表达", () => {
    expect(hasDiaryRelativeDay(["今", "天做完了"].join(""))).toBe(true);
    expect(hasDiaryRelativeDay("本周和妈妈通了电话，每天遛狗，周末剪完视频。")).toBe(false);
    expect(hasDiaryRelativeDay("收到明日之星的选票。")).toBe(false);
    expect(hasDiaryRelativeDay("明日去领取明日之星的奖项。")).toBe(true);
  });
  it("识别忽略标点空格后的长段摘抄，保留短句判断", () => {
    const text = "这次视频从周二完成一半到周四基本就绪最后周末正式剪完虽然反馈不是很多但我觉得节奏比前两次都要好一些";
    const data = { notes: [{ date: "2026-10-18", text }] } as ReviewData;
    expect(copiesLongDiaryPassage(text.slice(0, 20) + "；" + text.slice(20), data)).toBe(true);
    expect(copiesLongDiaryPassage("视频剪完啦，这次节奏比前两次好一些。", data)).toBe(false);
  });
});
