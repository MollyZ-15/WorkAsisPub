export interface Region {
  id: string;
  name: string;
  english: string;
  country: string;
  countryName: string;
  aliases: string[];
}
export interface Visit {
  id: string;
  regionId: string;
  country: string;
  date: string;
  note: string;
  recordedAt: string;
  source?: Source;
}
export interface Source {
  date: string;
  id: string;
  version: string;
  text: string;
}
export interface Candidate {
  id: string;
  regionId: string;
  date: string;
  evidence: string;
  source: Source;
  status: "pending" | "confirmed" | "ignored";
}
export interface TravelState {
  visits: Visit[];
  candidates: Candidate[];
  receipts: Record<string, string>;
}
export type TravelMutation = {
  action: "add" | "delete" | "confirm" | "ignore";
  operationId: string;
  id?: string;
  regionId?: string;
  date?: string;
  note?: string;
};
/**
 * 默认看哪张地图:多国时是世界地图(只挑一国就要在好几国之间二选一,画面也不好看),
 * 唯一国家时直接进该国,地图更大。首页卡片与成就墙都调它,免得两边规则又走岔。
 */
export function defaultCountry(visits: Visit[]) {
  const countries = [...new Set(visits.map((v) => v.country))];
  return countries.length === 1 ? countries[0] : "";
}
/**
 * 「最近去过」的展示名:国内给「中国-省份」,国外只给中文国名。
 * 「诺尔兰郡」这类行政区名看不出在哪,国名(挪威)才一眼可辨。
 * 目录构建时(scripts/build-travel-data.mjs)把 Intl.DisplayNames 生成的中文国名
 * 放在每个地区别名的最后,这里取它;个别缺别名时退回英文国名。
 */
export function placeLabel(region: Region) {
  if (region.country === "CHN") return `中国-${region.name}`;
  const last = region.aliases.at(-1);
  return last && !/^[A-Z]{2}-/.test(last) ? last : region.countryName;
}
export function travelSummary(visits: Visit[]) {
  const dated = visits.filter((v) => v.date);
  const latest = [...(dated.length ? dated : visits)]
    .reverse()
    .sort(
      (a, b) =>
        (dated.length ? b.date.localeCompare(a.date) : 0) ||
        b.recordedAt.localeCompare(a.recordedAt),
    )[0];
  return {
    regions: new Set(visits.map((v) => v.regionId)).size,
    countries: new Set(visits.map((v) => v.country)).size,
    latest,
  };
}
