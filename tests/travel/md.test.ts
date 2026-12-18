import { describe, expect, it } from "vitest";
import {
  addVisitMd,
  newRegionMd,
  parseRegionMd,
  removeVisitMd,
  repairVisitIds,
} from "@/lib/travel/md";
import type { Region } from "@/lib/travel/types";

const ZJ: Region = {
  id: "CHN-1820",
  name: "浙江省",
  english: "Zhejiang",
  country: "CHN",
  countryName: "China",
  aliases: [],
};

it("新建骨架 + 追加两次到访后能解析回来,未记日期段 date 为空", () => {
  let text = newRegionMd(ZJ);
  text = addVisitMd(text, { id: "a1", date: "2026-08-12", note: "西湖边发呆" });
  text = addVisitMd(text, { id: "b2", date: "", note: "转机" });
  const parsed = parseRegionMd(text);
  expect(parsed).toMatchObject({ regionId: "CHN-1820", country: "CHN" });
  expect(parsed?.visits).toEqual([
    expect.objectContaining({ id: "a1", date: "2026-08-12", note: "西湖边发呆" }),
    expect.objectContaining({ id: "b2", date: "", note: "转机" }),
  ]);
  expect(text).toContain("## 未记日期 <!-- id:b2 -->");
});

it("同 id 重复追加是幂等 no-op", () => {
  let text = newRegionMd(ZJ);
  text = addVisitMd(text, { id: "a1", date: "2026-08-12", note: "x" });
  const again = addVisitMd(text, { id: "a1", date: "2026-08-12", note: "x" });
  expect(again).toBe(text);
  expect(parseRegionMd(again)?.visits).toHaveLength(1);
});

it("删除中段只移除该段,其余内容和间隔保留", () => {
  let text = newRegionMd(ZJ);
  text = addVisitMd(text, { id: "a1", date: "2026-01-01", note: "第一段" });
  text = addVisitMd(text, { id: "b2", date: "2026-02-02", note: "第二段" });
  text = addVisitMd(text, { id: "c3", date: "2026-03-03", note: "第三段" });
  const next = removeVisitMd(text, "b2");
  expect(next).not.toBeNull();
  const parsed = parseRegionMd(next!);
  expect(parsed?.visits.map((v) => v.id)).toEqual(["a1", "c3"]);
  expect(next).toContain("第一段");
  expect(next).toContain("第三段");
  expect(removeVisitMd(text, "missing")).toBeNull();
});

it("手写无 id 段经修补获得 id,正文一字不动", () => {
  const text = `${newRegionMd(ZJ)}\n## 2026-09-01\n\n手写的回忆。\n`;
  const ids = ["generated-1"];
  const { text: repaired, changed } = repairVisitIds(text, () => ids.shift()!);
  expect(changed).toBe(true);
  expect(repaired).toContain("## 2026-09-01 <!-- id:generated-1 -->");
  expect(repaired).toContain("手写的回忆。");
  expect(parseRegionMd(repaired)?.visits[0]).toMatchObject({
    id: "generated-1",
    date: "2026-09-01",
    note: "手写的回忆。",
  });
  expect(repairVisitIds(repaired, () => "x").changed).toBe(false);
});

it("自由文本、图片与非日期标题一律保留且不视为到访", () => {
  const raw = `${newRegionMd(ZJ)}\n这里是浙江,老家。\n\n![photo](attachment.png)\n\n## 美食\n\n片儿川。\n\n## 2026-05-01 <!-- id:v1 -->\n\n五一回去了一趟。\n`;
  const parsed = parseRegionMd(raw);
  expect(parsed?.visits).toHaveLength(1);
  expect(parsed?.visits[0]).toMatchObject({ id: "v1", date: "2026-05-01" });
  const next = addVisitMd(raw, { id: "v2", date: "2026-06-01", note: "又回了" });
  expect(next).toContain("这里是浙江,老家。");
  expect(next).toContain("![photo](attachment.png)");
  expect(next).toContain("## 美食\n\n片儿川。");
  expect(parseRegionMd(next)?.visits.map((v) => v.id)).toEqual(["v1", "v2"]);
});

it("frontmatter 损坏或缺 regionId 的文件返回 null(跳过,不报错)", () => {
  expect(parseRegionMd("没有 frontmatter")).toBeNull();
  expect(parseRegionMd("---\ncountry: CHN\n---\n")).toBeNull();
  expect(parseRegionMd("---\n- 1\n- 2\n---\n")).toBeNull();
});
