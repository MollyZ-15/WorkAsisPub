import { describe, expect, it } from "vitest";
import { reduceRangeSelect } from "@/lib/taskbook/range-select";

describe("reduceRangeSelect", () => {
  it("无 anchor 时点选产出单日区间并锚定", () => {
    const { next, range } = reduceRangeSelect({ anchor: null }, "2026-10-25");
    expect(range).toEqual({ start: "2026-10-25", end: "2026-10-25" });
    expect(next.anchor).toBe("2026-10-25");
  });

  it("有 anchor 时再点更晚日期产出区间", () => {
    const { next, range } = reduceRangeSelect(
      { anchor: "2026-10-23" },
      "2026-10-25",
    );
    expect(range).toEqual({ start: "2026-10-23", end: "2026-10-25" });
    expect(next.anchor).toBeNull();
  });

  it("点得比 anchor 早时自动互换，与点击顺序无关", () => {
    const { range } = reduceRangeSelect(
      { anchor: "2026-10-25" },
      "2026-10-23",
    );
    expect(range).toEqual({ start: "2026-10-23", end: "2026-10-25" });
  });

  it("点与 anchor 同一天仍是单日", () => {
    const { next, range } = reduceRangeSelect(
      { anchor: "2026-10-23" },
      "2026-10-23",
    );
    expect(range).toEqual({ start: "2026-10-23", end: "2026-10-23" });
    expect(next.anchor).toBeNull();
  });

  it("区间成形后（anchor 已清空）再点重新锚定为单日", () => {
    const first = reduceRangeSelect({ anchor: null }, "2026-10-23");
    const second = reduceRangeSelect(first.next, "2026-10-25");
    expect(second.next.anchor).toBeNull();
    const third = reduceRangeSelect(second.next, "2026-11-02");
    expect(third.range).toEqual({ start: "2026-11-02", end: "2026-11-02" });
    expect(third.next.anchor).toBe("2026-11-02");
  });
});
