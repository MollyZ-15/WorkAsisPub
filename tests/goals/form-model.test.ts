import { describe, it, expect } from "vitest";
import { buildMetric } from "@/lib/goals/form-model";

const base = {
  habitName: "",
  quantityNames: [] as string[],
  eventType: "",
};

describe("buildMetric", () => {
  it("习惯主指标", () => {
    expect(buildMetric({ ...base, kind: "habit", habitName: "h_read0001" })).toEqual({
      metric: { source: "habit:h_read0001" },
    });
  });

  it("quantity 主指标多名 → \" + \" 连接求和", () => {
    expect(buildMetric({ ...base, kind: "quantity", quantityNames: ["q_saving01", "q_saving02"] })).toEqual({
      metric: { source: "quantity:q_saving01 + quantity:q_saving02" },
    });
  });

  it("event 主指标;空 slug 报错", () => {
    expect(buildMetric({ ...base, kind: "event", eventType: "travel" })).toEqual({
      metric: { source: "event:travel" },
    });
    expect(buildMetric({ ...base, kind: "event" })).toHaveProperty("error");
  });

  it("quantity 空 chips 报错;habit 空名报错", () => {
    expect(buildMetric({ ...base, kind: "quantity" })).toHaveProperty("error");
    expect(buildMetric({ ...base, kind: "habit" })).toHaveProperty("error");
    expect(buildMetric({ ...base, kind: "habit", habitName: "Read" })).toHaveProperty("error");
    expect(buildMetric({ ...base, kind: "quantity", quantityNames: ["words"] })).toHaveProperty("error");
  });

  it("固定来源 library/plans/manual", () => {
    expect(buildMetric({ ...base, kind: "library" })).toEqual({ metric: { source: "library" } });
    expect(buildMetric({ ...base, kind: "plans" })).toEqual({ metric: { source: "plans" } });
    expect(buildMetric({ ...base, kind: "manual" })).toEqual({ metric: { source: "manual" } });
  });

  it("existing 保留原 metric", () => {
    expect(buildMetric({
      ...base, kind: "existing", existingMetric: { source: "external:custom", target: 100 },
    })).toEqual({ metric: { source: "external:custom", target: 100 } });
  });
});
