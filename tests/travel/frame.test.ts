import { expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  frame,
  prepare,
  ringsOf,
  unwrapRing,
  viewBox,
  type Box,
  type Feature,
} from "@/lib/travel/frame";

const merc = (lat: number) =>
  (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;
const load = (country: string): Feature[] =>
  JSON.parse(
    readFileSync(path.join(process.cwd(), "public", "travel", `${country}.json`), "utf8"),
  ).features;
const width = (b: Box) => b.x1 - b.x0;
const ids = (country: string, ...names: string[]) => {
  const wanted = new Set(names);
  return new Set(load(country).filter((f) => wanted.has(f.properties.name ?? "")).map((f) => f.properties.id ?? ""));
};
const spanOf = (country: string, visited = new Set<string>()) =>
  width(frame(prepare(load(country), merc), visited));
const fullSpan = (country: string) => width(prepare(load(country), merc).reduce(
  (b, i) => ({ x0: Math.min(b.x0, i.x0), x1: Math.max(b.x1, i.x1), y0: b.y0, y1: b.y1 }),
  { x0: Infinity, x1: -Infinity, y0: 0, y1: 0 },
));

it("海外领地不再把本土挤成小点", () => {
  // 现状:FRA 全要素跨 121°,本土占不到 1/10
  expect(fullSpan("FRA")).toBeGreaterThan(100);
  expect(spanOf("FRA")).toBeLessThan(20);
  // 到访要素在主簇里时取景不放大:巴黎不该因为并集规则把盒撑开
  expect(spanOf("FRA", ids("FRA", "巴黎"))).toBeLessThan(20);
  // 到访的是海外领地时,宁可把盒放到能同时装下两者(紫色必须看得见,
  // 想细看本土或圭亚那各自放大即可),也不能像以前那样撑到 121°
  expect(spanOf("FRA", ids("FRA", "法属圭亚那"))).toBeLessThan(70);
  // 荷兰的加勒比荷兰同理
  expect(spanOf("NLD")).toBeLessThan(10);
  // 阿拉斯加 + 夏威夷不并入本土 48 州
  expect(spanOf("USA")).toBeGreaterThan(40);
  expect(spanOf("USA")).toBeLessThan(70);
});

it("跨换日线的国家取真实跨度,不回到 360°", () => {
  expect(spanOf("RUS")).toBeLessThan(200);
  expect(spanOf("NZL")).toBeLessThan(40);
  // 斐济整体就在换日线上,全部要素加起来也很窄
  expect(spanOf("FJI")).toBeLessThan(10);
});

it("本来正常的国家不受影响", () => {
  expect(spanOf("TUR")).toBeGreaterThan(15);
  expect(spanOf("TUR")).toBeLessThan(22);
});

it("已到访的海外领地一定留在视野里", () => {
  const guiana = ids("FRA", "法属圭亚那");
  const box = frame(prepare(load("FRA"), merc), guiana);
  const item = prepare(load("FRA"), merc).find((i) => guiana.has(i.id))!;
  // 紫色区域看不见就等于没记录:取景必须把它包进来
  expect(item.x0).toBeGreaterThanOrEqual(box.x0);
  expect(item.x1).toBeLessThanOrEqual(box.x1);
});

it("环级解缠:跨换日线的环拉直,不跨的保持原样", () => {
  expect(unwrapRing([[179, 0], [-179, 1]], 179)).toEqual([[179, 0], [181, 1]]);
  expect(unwrapRing([[10, 0], [11, 1]], 0)).toEqual([[10, 0], [11, 1]]);
});

it("边界数据不能退化:没有细条要素,名地要有可用的包围盒", () => {
  const countries = readdirSync(path.join(process.cwd(), "public", "travel")).filter(
    (f) => f.endsWith(".json") && f !== "catalog.json" && f !== "world.json",
  );
  const catalog = new Map(
    (
      JSON.parse(
        readFileSync(path.join(process.cwd(), "public", "travel", "catalog.json"), "utf8"),
      ) as Array<{ id: string; name: string }>
    ).map((r) => [r.id, r.name]),
  );
  let features = 0;
  let slivers = 0;
  const named = new Map<string, { w: number; h: number }>();
  for (const file of countries)
    for (const f of JSON.parse(
      readFileSync(path.join(process.cwd(), "public", "travel", file), "utf8"),
    ).features) {
      features++;
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      let points = 0;
      for (const ring of ringsOf(f.geometry)) {
        points += ring.length;
        for (const [x, y] of ring) {
          box[0] = Math.min(box[0], x);
          box[1] = Math.min(box[1], y);
          box[2] = Math.max(box[2], x);
          box[3] = Math.max(box[3], y);
        }
      }
      // 四个点的要素画出来不到 1px:这就是「记录过却看不到紫色」的根因,重建前有 442 个
      if (points <= 4) slivers++;
      const name = catalog.get(f.properties.id);
      if (name) named.set(name, { w: box[2] - box[0], h: box[3] - box[1] });
    }
  expect(features).toBe(4596);
  expect(slivers).toBeLessThan(30);
  // 这些地方的真实大小是几十到上百像素;任何一次过度简化都会先在这里现形
  for (const [name, min] of [
    ["伊斯坦堡省", 0.5],
    ["巴厘岛", 0.5],
    ["普吉府", 0.1],
    ["威尼斯省", 0.5],
    ["浙江省", 2],
    ["首尔", 0.1],
  ] as const) {
    expect(named.get(name)?.w, `${name} 的宽度`).toBeGreaterThan(min);
    expect(named.get(name)?.h, `${name} 的高度`).toBeGreaterThan(min);
  }
});

it("留白按比例,极小取景不会被留白吃掉", () => {
  const tight = viewBox({ x0: 0, x1: 0.5, y0: 0, y1: 0.5 });
  expect(width(tight)).toBeLessThan(1);
  // 退化盒(梵蒂冈、摩纳哥)有最小跨度兜底,不会是 0
  const point = viewBox({ x0: 0, x1: 0.001, y0: 0, y1: 0.001 });
  expect(width(point)).toBeGreaterThan(0.4);
  // 大跨度仍是 3% 量级的留白
  const wide = viewBox({ x0: 0, x1: 100, y0: 0, y1: 100 });
  expect(width(wide)).toBeGreaterThan(105);
});
