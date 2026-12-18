import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ReviewArchive from "@/components/review/ReviewArchive";

describe("review archive", () => {
  it("places annual reviews directly under the year and week/month reviews under the month", () => {
    const html = renderToStaticMarkup(
      React.createElement(ReviewArchive, {
        items: [
          { id: "2026-09-W2", kind: "week", excerpt: "Weekly" },
          { id: "2025", kind: "year", excerpt: "Previous year" },
          { id: "2026-09", kind: "month", excerpt: "Monthly" },
          { id: "2026", kind: "year", excerpt: "Annual" },
        ],
        error: false,
        selectedId: "2026",
        disabled: false,
        onSelect: () => {},
      }),
    );
    expect(html.indexOf("2026 年")).toBeLessThan(html.indexOf("Annual"));
    expect(html.indexOf("Annual")).toBeLessThan(html.indexOf("9 月"));
    expect(html.indexOf("9 月")).toBeLessThan(html.indexOf("Weekly"));
    expect(html.indexOf("9 月")).toBeLessThan(html.indexOf("Monthly"));
    expect(html.indexOf("Monthly")).toBeLessThan(html.indexOf("2025 年"));
    expect(html).toContain('aria-current="true"');
  });
});
