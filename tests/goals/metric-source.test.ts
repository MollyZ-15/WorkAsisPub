import { describe, it, expect } from "vitest";
import { parseMetricSource, formatMetricSource, progressUnit } from "@/lib/goals/metric-source";

describe("parseMetricSource", () => {
  it("parses a single-term habit source", () => {
    expect(parseMetricSource("habit:h_read0001")).toEqual({
      kind: "habit",
      terms: [{ kind: "habit", name: "h_read0001" }],
    });
  });

  it("parses a single-term quantity source", () => {
    expect(parseMetricSource("quantity:q_weight01")).toEqual({
      kind: "quantity",
      terms: [{ kind: "quantity", name: "q_weight01" }],
    });
  });

  it("parses a multi-term same-kind quantity source", () => {
    expect(parseMetricSource("quantity:q_saving01 + quantity:q_saving02")).toEqual({
      kind: "quantity",
      terms: [
        { kind: "quantity", name: "q_saving01" },
        { kind: "quantity", name: "q_saving02" },
      ],
    });
  });

  it("parses an event source", () => {
    expect(parseMetricSource("event:提交")).toEqual({
      kind: "event",
      terms: [{ kind: "event", name: "提交" }],
    });
  });

  it("rejects cross-kind multi-term sources as unknown", () => {
    expect(parseMetricSource("habit:h_read0001 + quantity:q_weight01")).toEqual({
      kind: "unknown",
      raw: "habit:h_read0001 + quantity:q_weight01",
    });
  });

  it("parses the fixed sources", () => {
    expect(parseMetricSource("library")).toEqual({ kind: "library" });
    expect(parseMetricSource("plans")).toEqual({ kind: "plans" });
    expect(parseMetricSource("manual")).toEqual({ kind: "manual" });
  });

  it("treats empty and garbage strings as unknown", () => {
    for (const s of ["", "垃圾", "habit:", "quantity:", "foo:bar", "habit:h_read0001 + ", "libraryx",
      "habit:阅读", "quantity:体重", "habit:read", "quantity:words",
      "habit:q_weight01", "quantity:h_read0001", "habit:h_read001", "quantity:q_weight001"]) {
      expect(parseMetricSource(s)).toEqual({ kind: "unknown", raw: s });
    }
  });
});

describe("formatMetricSource", () => {
  const valid = [
    "habit:h_read0001",
    "quantity:q_weight01",
    "quantity:q_saving01 + quantity:q_saving02",
    "habit:h_read0001 + habit:h_read0002",
    "event:提交",
    "library",
    "plans",
    "manual",
  ];

  it("round-trips every valid source string", () => {
    for (const s of valid) {
      const parsed = parseMetricSource(s);
      expect(parsed.kind).not.toBe("unknown");
      expect(formatMetricSource(parsed)).toBe(s);
    }
  });

  it("formats unknown sources as their raw string", () => {
    expect(formatMetricSource({ kind: "unknown", raw: "垃圾" })).toBe("垃圾");
  });
});

describe("progressUnit", () => {
  it("maps source kinds to units", () => {
    expect(progressUnit(parseMetricSource("habit:h_fit00001"))).toBe("次");
    expect(progressUnit(parseMetricSource("event:马拉松"))).toBe("次");
    expect(progressUnit(parseMetricSource("library"))).toBe("本");
    expect(progressUnit(parseMetricSource("quantity:q_save0001"))).toBe("");
    expect(progressUnit(parseMetricSource("manual"))).toBe("");
  });
});
