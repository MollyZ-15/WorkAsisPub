import { expect, it } from "vitest";
import { readFileSync } from "node:fs";

it("uses one compact navigation row instead of duplicate period headings", () => {
  const source = readFileSync("components/timeline/Timeline.tsx", "utf8");
  expect(source).not.toContain("日期与周期仅用于切换记录");
  expect(source).not.toContain('<h2 className="mt-5 text-xl');
  expect(source).toContain('aria-label="选择记录日期"');
});
it("keeps concise action labels and the embedded review status", () => {
  for (const file of ["components/diary/DiaryArchive.tsx", "components/review/ReviewEditor.tsx"]) {
    const source = readFileSync(file, "utf8");
    expect(source).not.toMatch(/>\s*(删除日记|删除复盘|编辑复盘)\s*</);
    expect(source).toContain("改模板");
  }
  expect(readFileSync("components/review/ReviewEditor.tsx", "utf8")).toContain('aria-label="复盘状态"');
});
