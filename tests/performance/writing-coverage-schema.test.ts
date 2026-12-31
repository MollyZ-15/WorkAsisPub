import {describe,expect,it} from "vitest";
import {writingCoverageLedgerSchema} from "../../lib/performance/writing-coverage-schema";

const covered={goalId:"G1",status:"covered",blockIndices:[0],sourceIds:["E1","E2"],reason:""};
const merged={goalId:"G2",status:"merged",blockIndices:[0],sourceIds:["E3"],reason:"同一正文块合并呈现"};
const omitted={goalId:"G3",status:"no-supported-outcome",blockIndices:[],sourceIds:["E4"],reason:"无本期已完成、可核验的成果"};
describe("goal coverage ledger wire contract",()=>{
 it("accepts covered, merged and reasoned no-outcome rows; allows intended shared body indexes",()=>{
  expect(writingCoverageLedgerSchema.parse([covered,merged,omitted])).toEqual([covered,merged,omitted]);
  expect(writingCoverageLedgerSchema.parse([{...omitted,goalId:"U",status:"not-selected",sourceIds:["E4"]}])).toHaveLength(1);
  expect(writingCoverageLedgerSchema.parse([])).toEqual([]);
 });
 it("rejects wrong or duplicate goal IDs, unknown statuses and unexpected fields",()=>{
  for(const value of [
   [{...covered,goalId:"G0"}],[{...covered,goalId:"G01"}],[{...covered,goalId:"annual"}],[{...covered,goalId:"u"}],
   [covered,{...merged,goalId:"G1"}],[{...covered,status:"partial"}],
   [{...covered,other:"untrusted"}],
  ])expect(writingCoverageLedgerSchema.safeParse(value).success).toBe(false);
 });
 it("rejects duplicate, noninteger, negative, excess or malformed refs/indexes",()=>{
  for(const value of [
   [{...covered,blockIndices:[0,0]}],[{...covered,blockIndices:[40]}],[{...covered,blockIndices:[-1]}],
   [{...covered,blockIndices:["0"]}],[{...covered,blockIndices:[0.5]}],[{...covered,sourceIds:["E0"]}],
   [{...covered,sourceIds:["E1","E1"]}],[{...covered,sourceIds:["E01"]}],
   [{...covered,sourceIds:["not-a-source"]}],
  ])expect(writingCoverageLedgerSchema.safeParse(value).success).toBe(false);
 });
 it("requires supported outcomes to point to both body and evidence; omissions need no body and bounded reason",()=>{
  for(const value of [
   [{...covered,blockIndices:[]}],[{...covered,sourceIds:[]}],[{...merged,sourceIds:[]}],
   [{...omitted,blockIndices:[0]}],[{...omitted,reason:undefined}],[{...omitted,sourceIds:[]}],[{...covered,reason:undefined}],
   [{...omitted,reason:"  "}],[{...omitted,reason:"一".repeat(501)}],[{...omitted,status:"not-selected",reason:""}],[{...omitted,status:"not-selected",blockIndices:[0]}],
  ])expect(writingCoverageLedgerSchema.safeParse(value).success).toBe(false);
 });
});

it("omission-only model wire accepts no redundant blockIndices, normalizes to empty",()=>{
 const parsed=writingCoverageLedgerSchema.parse([{goalId:"G1",status:"not-selected",sourceIds:["E1"],reason:"本次报奖聚焦另一个已核实成果"}]);
 expect(parsed[0].blockIndices).toEqual([]);
});
