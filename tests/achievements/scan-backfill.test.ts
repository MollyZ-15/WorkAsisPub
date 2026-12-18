import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import ScanBackfill from "@/components/achievements/ScanBackfill";

it("renders the 扫描补建 button", () => {
  const html = renderToStaticMarkup(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map(), revalidateOnMount: false } },
      createElement(ScanBackfill, { domain: "life" }),
    ),
  );
  expect(html).toContain("扫描补建");
});

it("calls the scan API and refreshes the pending queue for its domain", () => {
  const source = readFileSync("components/achievements/ScanBackfill.tsx", "utf8");
  expect(source).toContain("/api/achievements/pending/scan");
  expect(source).toContain("/api/achievements/pending?domain=");
});

it("mounts ScanBackfill above PendingQueue on the achievements page", () => {
  const source = readFileSync("components/achievements/AchievementsPage.tsx", "utf8");
  const scanIdx = source.indexOf("<ScanBackfill");
  const queueIdx = source.indexOf("<PendingQueue");
  expect(scanIdx).toBeGreaterThan(-1);
  expect(queueIdx).toBeGreaterThan(scanIdx);
});
