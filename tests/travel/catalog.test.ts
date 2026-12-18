import { expect, it } from "vitest";
import { catalog, regionsById, searchRegions, suggestRegions } from "@/lib/travel/catalog";

const ids = (regions: { id: string }[]) => regions.map((r) => r.id);

it("折叠变音符号,让数据库里有、用户打得出的名字都能命中", () => {
  // Natural Earth 的 english 与 name_alt 用不同变音形式(如 Sirnak / Şırnak)
  expect(ids(searchRegions("Málaga"))).toContain("ESP-5834");
  expect(ids(searchRegions("Malaga"))).toContain("ESP-5834");
  expect(ids(searchRegions("São Paulo"))).toContain("BRA-1311");
  expect(ids(searchRegions("Zürich"))).toContain("CHE-176");
  expect(ids(searchRegions("Sırnak"))).toContain("TUR-3044");
  expect(ids(searchRegions("sirnak"))).toContain("TUR-3044");
  expect(ids(searchRegions("Ontário"))).toContain("CAN-682");
});

it("按相关度排序,国家名命中不再返回任意 30 条", () => {
  const turkey = searchRegions("土耳其");
  expect(turkey.length).toBe(30);
  expect(turkey.every((r) => r.country === "TUR")).toBe(true);
  // 排序稳定:同一个查询两次结果一致
  expect(ids(turkey)).toEqual(ids(searchRegions("土耳其")));
  // 名称命中排在别名命中之前
  const zhejiang = searchRegions("浙江 中国");
  expect(zhejiang[0].id).toBe("CHN-1820");
  expect(searchRegions("Ontario").some((r) => r.id === "CAN-682")).toBe(true);
});

it("严格搜索不吃模糊结果,AI 抽取的严格语义不受影响", () => {
  expect(searchRegions("伊斯坦布尔")).toHaveLength(0);
  expect(searchRegions("佛罗伦萨")).toHaveLength(0);
});

it("译名不同时给出相近地区,由人确认", () => {
  expect(ids(suggestRegions("伊斯坦布尔"))).toContain("TUR-2265");
  expect(ids(suggestRegions("佛罗伦萨"))).toContain("ITA-5386");
  // 拼写错误也兜得住
  expect(ids(suggestRegions("istanbull"))).toContain("TUR-2265");
  // 目录只到省/州级,城市级(雪梨/悉尼)不应瞎猜
  expect(suggestRegions("雪梨")).toHaveLength(0);
  expect(suggestRegions("悉尼")).toHaveLength(0);
});

it("目录用繁体写的中文名,输入简体也能命中", () => {
  // 目录里是「拉普蘭區」,用户不会这么打
  expect(ids(searchRegions("拉普兰区"))).toContain("FIN-3176");
  expect(ids(searchRegions("拉普蘭區"))).toContain("FIN-3176");
  expect(ids(searchRegions("克莱佩达县"))).toContain("LTU-935");
  expect(ids(searchRegions("维埃纳省"))).toContain("FRA-5354");
});

it("译名差一两个字时给建议,但不相干的撞车不给", () => {
  // Klaipeda 是通行拼法,目录英文名是 Klaipedos
  expect(ids(suggestRegions("Klaipeda"))).toContain("LTU-935");
  // malaga 与 kgalagadi 的公共子串是 alaga,却毫无关系:首尾不相接的不算相近
  expect(ids(suggestRegions("Malaga"))).not.toContain("BWA-2625");
});

it("7 条无名的争议区不进索引,不会以空白行出现在建议里", () => {
  // 它们只有 「AQ-X02~」这类内部编码,搜出来也认不出是什么
  expect(searchRegions("AQ-X02~")).toHaveLength(0);
  expect(searchRegions("南极洲").some((r) => !r.name.trim())).toBe(false);
  // 但它们仍在 regionsById 里:历史足迹要能解析出名称
  expect(regionsById.has("ATA+99?")).toBe(true);
});

it("目录里没有孤立区域:regionsById 覆盖每条目录", () => {
  expect(regionsById.size).toBe(catalog.length);
});
