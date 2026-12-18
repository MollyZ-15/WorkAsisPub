import { describe, it, expect } from "vitest";
import { autoWeekdays, habitWeekdays } from "@/lib/habits/schedule";

describe("autoWeekdays", () => {
  it("daily 与每周 7 次返回 null(每天)", () => {
    expect(autoWeekdays("daily")).toBeNull();
    expect(autoWeekdays(undefined)).toBeNull();
    expect(autoWeekdays({ type: "daily" })).toBeNull();
    expect(autoWeekdays(7)).toBeNull();
  });

  it("每周 3 次摊到 二/四/日(spec 例子)", () => {
    expect(autoWeekdays(3)).toEqual([1, 3, 6]);
    expect(autoWeekdays({ type: "weekly", count: 3 })).toEqual([1, 3, 6]);
  });

  it("每月 N 次按每周 N 次摊(周看板内安排)", () => {
    expect(autoWeekdays({ type: "monthly", count: 2 })).toEqual([2, 6]);
  });
});

describe("habitWeekdays", () => {
  it("手动 weekdays 优先于自动摊天", () => {
    expect(habitWeekdays({ id: "h_paint001", name: "画画", freq: 3, weekdays: [0, 5] })).toEqual([0, 5]);
    expect(habitWeekdays({ id: "h_paint001", name: "画画", freq: 3 })).toEqual([1, 3, 6]);
  });
});
