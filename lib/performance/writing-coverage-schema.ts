import {z} from "zod";

/**
 * Shared goal-coverage wire contract for Timeline direct writing and free-chat
 * tools. Short G/E references are issued by the current immutable snapshot;
 * schema validity alone does not authorize a goal, evidence or outcome.
 */
export const writingGoalIdSchema=z.string().regex(/^(?:G[1-9]\d{0,5}|U)$/);
export const writingCoverageSourceIdSchema=z.string().regex(/^E[1-9]\d{0,8}$/);
const unique=<T>(xs:T[])=>new Set(xs).size===xs.length;
const blockIndices=z.array(z.number().int().min(0).max(39)).max(40).refine(unique,"正文索引重复");
const sourceIds=z.array(writingCoverageSourceIdSchema).min(1).max(400).refine(unique,"证据索引重复");
const reason=z.string().trim().max(500);
const base={goalId:writingGoalIdSchema,blockIndices,sourceIds};
const supported=(row:{blockIndices:number[];sourceIds:string[]})=>row.blockIndices.length>0&&row.sourceIds.length>0;
const covered=z.object({...base,status:z.literal("covered"),reason}).strict().refine(supported,"完成覆盖须关联正文和证据");
const merged=z.object({...base,status:z.literal("merged"),reason}).strict().refine(supported,"合并覆盖须关联正文和证据");
const omittedReason=(row:{blockIndices:number[];reason:string})=>row.blockIndices.length===0&&row.reason.length>0;
const omitted=z.object({...base,blockIndices:blockIndices.default([]),status:z.literal("no-supported-outcome"),reason}).strict().refine(omittedReason,"未覆盖项须说明原因，不得关联正文");
const notSelected=z.object({...base,blockIndices:blockIndices.default([]),status:z.literal("not-selected"),reason}).strict().refine(omittedReason,"未选入项须说明原因，不得关联正文");
export const writingGoalCoverageSchema=z.discriminatedUnion("status",[covered,merged,omitted,notSelected]);
/** Distinct goal rows; shared body/source refs across rows are allowed only for
 * the business validator to verify actual merged, cited, scoped contributions. */
export const writingCoverageLedgerSchema=z.array(writingGoalCoverageSchema).max(500).refine(rows=>unique(rows.map(row=>row.goalId)),"目标覆盖决策重复");
export type WritingGoalCoverage=z.infer<typeof writingGoalCoverageSchema>;
export type WritingCoverageLedger=z.infer<typeof writingCoverageLedgerSchema>;

/** Safe, content-free contextual bound issue. Scope/citation membership remains
 * a business validation concern: this function knows only the body count. */
export type WritingCoverageBlockIssue={goalId:string;blockIndices:number[];bodyCount:number};
export function writingCoverageBlockIssues(ledger:readonly WritingGoalCoverage[],bodyCount:number):WritingCoverageBlockIssue[]{
 return ledger.flatMap(row=>{
  const bad=row.blockIndices.filter(i=>i>=bodyCount);
  return bad.length?[{goalId:row.goalId,blockIndices:bad,bodyCount}]:[];
 });
}
