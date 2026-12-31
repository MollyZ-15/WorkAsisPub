import {describe,it,expect} from "vitest";
import {archiveEvidence,archivePeriod} from "@/lib/performance/archive-evidence";
import {packEvidence} from "@/lib/performance/writing-pack";
const period={from:"2026-01-01",to:"2026-12-31"};
const report=(title:string,content:string,p=period)=>archiveEvidence({rel:"Work/绩效/"+title+".md",title,mode:"performance"},content,p).evidence;
const awards=(content:string,p=period)=>archiveEvidence({rel:"Work/各种获奖/合成荣誉.md",title:"合成荣誉",mode:"award"},content,p).evidence;
describe("formal archives: period, attribution, and authentic verbatim claim",()=>{
 it("admits undated sections of a named H1 report; separates next planning",()=>{
  const p=report("2026年中期审视","# 甲项目\n【当前进展】\n- 我负责完成合成协议；覆盖87%。\n- 验证资源利用率提升3倍。\n【下一步规划】\n- 计划将覆盖率提升99%。");
  expect(p).toHaveLength(3);
  expect(p.map(s=>s.archive?.fact)).toEqual(["reported","reported","plan"]);
  expect(p.every(s=>s.archive?.period.from==="2026-01-01"&&s.archive?.period.to==="2026-06-30")).toBe(true);
  expect(p.find(s=>s.text.includes("99%"))?.archive?.fact).toBe("plan");
  expect(report("2026年中期审视","当前覆盖87%。",{from:"2026-04-01",to:"2026-06-30"})).toEqual([]);
 });
 it("allows a current personal award narrative without inventing a contribution date, preserving award time",()=>{
  const rows=awards("## 合成个人奖\n- **获奖事迹**：我负责测试设计，开发提效约7倍。\n- **获奖成员**：本人\n- **获奖时间**：2026-11-12");
  const result=rows.find(r=>r.archive?.fact==="reported")!;
  expect(result.text).toContain("开发提效约7倍");
  expect(result.archive).toMatchObject({basis:"award-date",awardDate:"2026-11-12",attribution:"individual-award"});
  expect(rows.some(r=>r.archive?.fact==="honor")).toBe(true);
  const packed=packEvidence(rows);
  expect(packed.pages[0].groups[0].rows.find(r=>r[3].includes("7倍"))?.[4]).toEqual(result.archive);
 });
 it("distinguishes historical contribution window from current award event even within one archive",()=>{
  const rows=awards("**往期团队奖**\n- **获奖事迹**：团队完成99项，耗时降低88%。\n- **获奖成员**：本人、同事甲\n- **获奖时间**：2026-02-03（2025年一季度）\n\n**本期团队奖**\n- **获奖事迹**：团队完成33项，客户验证。\n- **获奖成员**：本人、同事甲\n- **获奖时间**：2026-11-12");
  expect(rows.some(r=>r.text.includes("99项")||r.text.includes("88%"))).toBe(false);
  expect(rows.some(r=>r.archive?.headings?.some(h=>h.includes("往期团队奖"))&&r.archive?.fact==="honor")).toBe(true);
  expect(rows.find(r=>r.text.includes("33项"))?.archive).toMatchObject({attribution:"team",basis:"award-date",fact:"reported"});
  expect(archivePeriod("2025年一季度")).toEqual({from:"2025-01-01",to:"2025-03-31"});
 });
 it("accepts alternate explicit date fields and Q/H windows; rejects partial overlaps unknown periods and AI-generated drafts",()=>{
  expect(archivePeriod("2026 Q3")).toEqual({from:"2026-07-01",to:"2026-09-30"});
  expect(archivePeriod("2026 H2")).toEqual({from:"2026-07-01",to:"2026-12-31"});
  expect(archivePeriod("2026年度自评")).toEqual(period);
  expect(awards("## 合成个人奖\n获奖事迹：完成11项\n获奖时间：2026-11-12\n贡献周期：2025年度").some(s=>s.text.includes("11项"))).toBe(false);
  expect(awards("## 合成个人奖\n获奖事迹：完成11项\n获奖时间：2026-11-12（XX期）").some(s=>s.text.includes("11项"))).toBe(false);
  expect(awards("## 合成个人奖\n获奖事迹：完成11项\n获奖时间：2026-11-12\n贡献周期：2026下半年",{from:"2026-09-01",to:"2026-12-31"}).some(s=>s.text.includes("11项"))).toBe(false);
  expect(report("2026年度绩效","---\nworkasisWriting: true\ngenerated: true\n---\n我完成99项")).toEqual([]);
  expect(report("2026年度绩效","【当前进展】\n完成42项。待补XX项。")).toHaveLength(1);
 });
 it("keeps ordinary explicitly dated records and avoids date invention in untitled files",()=>{
  expect(report("旧归档","2026-03-05: 我完成2次验证。\n2025-02-01: 我完成99次验证。")).toHaveLength(1);
  expect(report("旧归档","我完成99次验证。")).toEqual([]);
 });
});

it("reads administrative year qualifiers, separated award classification and narrative with ordinary task vocabulary",()=>{
 const rows=awards("**荣誉甲**\n- **奖项分类**：个人\n- **获奖事迹**：整理分散待办，完成6项优化，并希望共同推进后续应用。\n- **获奖成员**：示例成员\n- **获奖时间**：2026-11-17（2026年即时）\n\n**荣誉乙**\n- **奖项分类**：团队\n- **获奖事迹**：完成77项优化。\n- **获奖时间**：2026-05-07（2025年即时）");
 expect(rows.find(r=>r.text.includes("6项"))?.archive).toMatchObject({attribution:"individual-award",fact:"reported",basis:"contribution-period",period});
 expect(rows.find(r=>r.text.includes("希望共同"))?.archive?.fact).toBe("plan");
 expect(rows.some(r=>r.text.includes("77项"))).toBe(false);
 expect(rows.some(r=>r.archive?.fact==="honor"&&r.archive.awardDate==="2026-05-07")).toBe(true);
});
it("Chinese top-level section clears inherited planning, while numeric subitems stay subordinate",()=>{
 const rows=report("2026 H1","二、阶段成果\n【下一步规划】\n1、计划扩展99项。\n三、技术影响\t\n1、组织线上交流，累计500人。\n2、交付样机3套。");
 expect(rows.find(r=>r.text.includes("99项"))?.archive?.fact).toBe("plan");
 expect(rows.find(r=>r.text.includes("500人"))?.archive?.fact).toBe("reported");
 expect(rows.find(r=>r.text.includes("3套"))?.archive?.fact).toBe("reported");
});

it("preserves known complete metric clause despite unrelated placeholders and parent project role headings",()=>{
 const rows=report("2026 H1","一、合成技术项目Owner\n【当前进展】\n- 验证XXX案例，定位准确率85%+，支撑定位XX问题。");
 expect(rows).toHaveLength(1);
 expect(rows[0].text).toContain("定位准确率85%+");
 expect(rows[0].text).not.toContain("XX");
 expect(rows[0].archive?.headings).toContain("一、合成技术项目Owner");
 expect(rows[0].archive?.section).toContain("合成技术项目Owner");
});

it("admits confirmed manually authored archive saved through the app, but no unconfirmed/generated result loop",()=>{
 const base="---\nworkasisWriting: true\nfrom: '2026-01-01'\nto: '2026-06-30'\n";
 expect(report("已确认手写",base+"generated: false\n---\n我完成31项验证。")).toHaveLength(1);
 expect(report("已确认生成",base+"generated: true\n---\n我完成31项验证。")).toEqual([]);
 expect(report("未知来源",base+"---\n我完成31项验证。")).toEqual([]);
});
