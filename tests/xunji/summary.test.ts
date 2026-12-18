import { describe, it, expect } from "vitest";
import { summarizeTrains, segmentFor } from "@/lib/xunji/summary";

/**
 * 训记按日数据 → 打卡概要段(spec 2026-09-24):
 * 多次训练合并;时长 Σ(end-start),缺时间按组 time 兜底;
 * 容量 = Σ weight×reps;有容量前缀「力量训练」,纯有氧「训练」;
 * 无组数(纯有氧)不写括号明细。
 */
describe("summarizeTrains", () => {
  it("无训练返回 null", () => {
    expect(summarizeTrains([])).toBeNull();
  });

  it("单次力量训练:时长取 end-start,容量按组累加", () => {
    const day = summarizeTrains([
      {
        datestr: "2026-09-24",
        start: Date.UTC(2026, 8, 24, 10, 0),
        end: Date.UTC(2026, 8, 24, 11, 32),
        movements: [
          { name: "杠铃卧推", sets: [{ weight: "60", reps: "8" }, { weight: "60", reps: "8" }, { weight: "60", reps: "8" }, { weight: "60", reps: "8" }] },
          { name: "深蹲", sets: [{ weight: 100, reps: 5 }, { weight: 100, reps: 5 }, { weight: 100, reps: 5 }, { weight: 100, reps: 5 }, { weight: 100, reps: 5 }] },
        ],
      },
    ]);
    expect(day).toEqual({ minutes: 92, movements: 2, sets: 9, volumeKg: 60 * 8 * 4 + 100 * 5 * 5 });
  });

  it("同日多次训练合并", () => {
    const day = summarizeTrains([
      { start: 0, end: 30 * 60_000, movements: [{ name: "卧推", sets: [{ weight: 60, reps: 10 }] }] },
      { start: 0, end: 40 * 60_000, movements: [{ name: "跑步", metrics: {} }] },
    ]);
    expect(day?.minutes).toBe(70);
    expect(day?.movements).toBe(2);
    expect(day?.sets).toBe(1);
    expect(day?.volumeKg).toBe(600);
  });

  it("缺 start/end 时按组 time(秒)兜底;非法重量按 0 计", () => {
    const day = summarizeTrains([
      { movements: [{ name: "平板支撑", sets: [{ time: 120 }, { time: 90 }, { weight: "abc", reps: "x" }] }] },
    ]);
    expect(day?.minutes).toBe(4); // 210 秒 → 3.5 → 四舍五入 4
    expect(day?.volumeKg).toBe(0);
  });
});

describe("segmentFor", () => {
  it("力量训练:前缀 + 时长 + 括号明细", () => {
    expect(segmentFor({ minutes: 92, movements: 8, sets: 32, volumeKg: 8600 }))
      .toBe("力量训练 92 分钟(8 动作·32 组·容量 8600kg)");
  });

  it("纯有氧(无容量):前缀「训练」", () => {
    expect(segmentFor({ minutes: 30, movements: 1, sets: 0, volumeKg: 0 }))
      .toBe("训练 30 分钟");
  });

  it("时长未知:省略时长", () => {
    expect(segmentFor({ minutes: null, movements: 3, sets: 9, volumeKg: 1200 }))
      .toBe("力量训练(3 动作·9 组·容量 1200kg)");
  });
});
