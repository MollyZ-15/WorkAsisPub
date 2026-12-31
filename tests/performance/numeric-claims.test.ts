import {describe,it,expect} from "vitest";
import {numericClaims} from "../../lib/performance/numeric-claims";
const claims=(s:string)=>numericClaims(s);
const equal=(a:string,b:string)=>expect(claims(a)).toEqual(claims(b));
const different=(a:string,b:string)=>expect(claims(a)).not.toEqual(claims(b));
describe("strict numeric claim normalization",()=>{
 it("normalizes exact comparison phrasing and lexical units without changing threshold",()=>{
  equal("耗时<40s","耗时小于40秒");equal("低于 40 秒","<40s");
  equal("不足40秒","<40s");equal("不超过40秒","≤40s");
  equal("小于等于40秒","<=40s");equal("不大于40秒","≤40s");
  equal("高于40秒",">40s");equal("超过40秒",">40s");
  equal("不少于40秒","≥40s");equal("大于等于40秒",">=40s");
  equal("２０毫秒","20ms");equal("２０μs","20微秒");equal("20纳秒","20ns");
  equal("1,234 项","１２３４项");
 });
 it("retains strict versus inclusive bounds, exactness, magnitude and units",()=>{
  different("<40s","≤40s");different(">40s","≥40s");different("<40s",">40s");
  different("小于40s","40s");different("0.04s","40ms");different("40s","40ms");
  different("40s","40");different("1.0人周","1人周");
  different("约1人周","1人周");different("约8倍","8倍");
  equal("约8倍","8倍左右");equal("≈8倍","大约8倍");
  different("约8倍","8倍以上");different("约8倍","近8倍");
  different("100+项","100项");equal("100+项","100项+");
  different("100+项","超过100项");different("100余项","100项");
  different("100项","100条");
 });
 it("retains explicit sign, plus/minus uncertainty and technical literal numbers",()=>{
  equal("−8%","-8%");equal("＋８％","+8%");equal("±8ms","+/-8毫秒");
  different("-8%","8%");different("+8%","8%");different("±8%","+8%");
  different("6G","7G");expect(claims("L4 IPv6 v2.2")).toEqual(["4","6","2.2"]);
  different("100%-120%","120%");
 });
 it("does not allow a range endpoint to become an exact standalone claim or approximate endpoint",()=>{
  equal("10～20秒","10~20s");equal("10至20秒","10到20s");
  different("10~20s","20s");different("10~20s","约20s");
  different("10~20s","20~10s");different("10~20s","10~20ms");
  different("10s-20s","10ms-20ms");
  different("1+2","1+");
  different("1+2","1");
  different("40±2s","40");
  different("40±2s","2s");
  equal("40 +/- 2毫秒","40±2ms");
  different("1/2","1");
  different("3:5","5");
  different("40秒内","40秒");
  equal("不等于40秒","≠40s");
  different("不等于40秒","40秒");
  different("40sec","40");
  equal("40sec","40秒");
  different("2km","2");
  equal("2公里","2km");
  different("20Mbps","20");
  different("5元/人","5元");
  equal("20秒/次","20s/次");
  expect(claims("2年3月")).toEqual(["2年","3月"]);
  expect(claims("3L4")).toEqual(["3L4"]);
 });
 it("handles independent numeric tokens, NFKC and ordinary lexical verbs conservatively",()=>{
  equal("耗时＜４０ｓ；提升约８倍，覆盖１，２３４项","耗时小于40秒；提升8倍左右，覆盖1234项");
  expect(claims("节约40秒")).toEqual(["40s"]);
  expect(claims("完成40项\n不超过50项")).toEqual(["40项","≤50项"]);
  expect(claims("MS8 svc")).toEqual(["8"]);
  different("约小于40秒","小于40秒");
 });
});

it("preserves counted-unit identity when a magnitude qualifier appears inside the unit",()=>{
 for(const magnitude of ["千","万","亿"])for(const qualifier of ["余","多"]){
  const lines=numericClaims(`13${magnitude}${qualifier}行`),cash=numericClaims(`13${magnitude}${qualifier}元`),people=numericClaims(`13${magnitude}${qualifier}人`);
  expect(lines).toEqual(numericClaims(`13${qualifier}${magnitude}行`));expect(lines).not.toEqual(cash);expect(lines).not.toEqual(people);expect(lines).not.toEqual(numericClaims(`13${magnitude}行`));
 }
});
