import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import QuantitySyncSettings from "@/components/settings/QuantitySyncSettings";
const state = vi.hoisted(() => ({ values: [] as unknown[] }));
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useState: (initial: unknown) => actual.useState(state.values.length ? state.values.shift() : initial) };
});
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));
it("labels preview totals, rows and history in the actual target unit", () => {
  state.values = [
    { binding: { unit: "词", mode: "sync", sync: {} }, goals: [{ rel: "goal", title: "Words", eligible: true }], habits: [], history: [{ id: "record", date: "2026-09-30", value: 4, source: "bbdc" }] },
    "goal", "2026-01-01", "2026-12-31", "",
    { unit: "词", before: 2, after: 4, overlap: 1, rows: [{ date: "2026-09-30", value: 4 }], start: "2026-01-01", end: "2026-12-31" },
  ];
  const html = renderToStaticMarkup(React.createElement(QuantitySyncSettings, { source: "bbdc" }));
  expect(html).toContain("覆盖部分累计 2 词 → 4 词，差额 2 词");
  expect(html).toContain("<td>4 词</td>");
  expect(html).toContain("2026-09-30 · 4 词");
});
it("offers a GET retry outside the disabled editing fieldset", async () => {
  const code = await readFile("components/settings/QuantitySyncSettings.tsx", "utf8");
  const retry = code.indexOf("重新加载同步设置");
  expect(retry).toBeGreaterThan(code.indexOf("</fieldset>"));
  expect(code).toContain("setLoadAttempt(n => n + 1)");
  expect(code).toContain("[url, loadAttempt]");
});
it("renders usable BBDC target and range controls", () => {
  const html = renderToStaticMarkup(React.createElement(QuantitySyncSettings, { source: "bbdc" }));
  for (const label of ["绑定目标", "接管起点", "接管终点", "预览接管", "缺失数据不补零"]) expect(html).toContain(label);
  expect(html).toContain("关联习惯（可选）");
});
it("does not ship server modules or credentials in the settings client bundle", async () => {
  const result = await build({ entryPoints: ["components/settings/QuantitySyncSettings.tsx"], bundle: true, platform: "browser", write: false, metafile: true, logLevel: "silent" });
  expect(Object.keys(result.metafile!.inputs).some(name => /lib\/quantities\/sync\.ts|better-sqlite3/.test(name))).toBe(false);
});
