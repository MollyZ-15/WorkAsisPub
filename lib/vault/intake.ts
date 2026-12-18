import type { RecordDay } from "@/lib/bbdc/client";
import {
  FactInputError,
  writeDailyFact,
} from "./records";
import type { VaultStore } from "./store";

/**
 * 打卡 intake — 全部打卡/数量/事件事实写入的唯一入口。
 *
 * interface 仅 applyFact / retractFact；内部拥有：receipt 幂等、
 * 来源托管锁、expected 校验、写串行（VaultStore checked write）、
 * quantity→habit 联动、索引联动（每次日记落盘后在写队列内更新）。
 * DailyNotes 只负责笔记内容；事实由 records 内部写入。
 */
export type ApplyFactInput = {
  operationId?: string;
  expected?: boolean | number;
} & (
  | { kind: "habit"; date: string; id: string; done?: boolean; note?: string; source?: string; noteOnly?: boolean; remove?: boolean }
   | { kind: "quantity"; date: string; id: string; mode: "add" | "replace" | "adjust-month" | "edit-record"; value: number; historicalHabitId?: string; note?: string; progress?: boolean; expectedTotal?: number; recordId?: string; expectedSnapshot?: string }
  | { kind: "quantity"; date: string; id: string; mode: "supplement" | "extra"; value: number }
  | { kind: "quantity"; source: "bbdc"; id: string; account: string; habit: string; rows: RecordDay[] }
  | {
      kind: "event"; date: string; action: "add" | "update";
      id: string; type: string; title: string;
      start: string; end?: string; people?: string[]; note?: string; goalId?: string; goalRel?: string;
      fromDate?: string;
    }
);

export type RetractFactInput =
  | { kind: "habit"; id: string; date: string; source?: string; operationId?: string; expected?: boolean }
  | { kind: "quantity"; id: string; date: string; operationId: string; expected?: number; historicalHabitId?: string }
  | { kind: "event"; id: string; fromDate: string; operationId?: string };

export type ApplyFactResult = { total?: number; replayed: boolean; checkedHabits?: string[] };

export async function applyFact(store: VaultStore, index: string | undefined, input: ApplyFactInput): Promise<ApplyFactResult> {
  return apply(store, index, input);
}

export async function retractFact(store: VaultStore, index: string, input: RetractFactInput): Promise<{ replayed: boolean }> {
  if (input.kind === "quantity") return applyFact(store, index, { ...input, mode: "replace", value: 0 });
  const result = input.kind === "habit"
    ? await writeDailyFact(store, {
        date: input.date, operationId: input.operationId, expectedValue: input.expected,
        fact: { kind: "habit", name: input.id, done: false, ...(input.source && input.source !== "manual" ? { source: input.source } : {}) },
      }, index)
    : await writeDailyFact(store, {
        date: input.fromDate, operationId: input.operationId,
        fact: { kind: "event", action: "delete", id: input.id, fromDate: input.fromDate },
      }, index);
  return result;
}

async function apply(store: VaultStore, index: string | undefined, input: ApplyFactInput): Promise<ApplyFactResult> {
  const { operationId, expected } = input;
  switch (input.kind) {
    case "habit": {
      const source = input.source ?? "manual";
      if (source === "manual") {
        return writeDailyFact(store, {
          date: input.date, operationId, expectedValue: expected,
          fact: { kind: "habit", name: input.id, done: input.done, note: input.note, noteOnly: input.noteOnly, remove: input.remove },
        }, index);
      }
      return writeDailyFact(store, {
        date: input.date, operationId, expectedValue: expected,
        fact: { kind: "habit", name: input.id, done: input.done, note: input.note, source, noteOnly: input.noteOnly, remove: input.remove },
      }, index);
    }
    case "quantity": {
      if ("historicalHabitId" in input && input.historicalHabitId !== undefined && (!("mode" in input) || input.mode !== "replace")) throw new FactInputError("Historical quantity correction requires replace mode");
      if ("rows" in input) {
        // Each saved row is indexed, even if a later row in the batch fails.
        let replayed = input.rows.length > 0;
        for (const row of input.rows) {
          const result = await writeDailyFact(store, {
            date: row.date, operationId, expectedValue: expected,
            fact: { kind: "quantity", mode: "bbdc", name: input.id, account: input.account, habit: input.habit, row },
          }, index);
          replayed = replayed && result.replayed;
        }
        return { replayed };
      }
       if (input.mode === "add" || input.mode === "replace" || input.mode === "adjust-month" || input.mode === "edit-record") {
        return writeDailyFact(store, {
          date: input.date, operationId, expectedValue: expected,
          fact: { kind: "quantity", name: input.id, mode: input.mode, value: input.value, historicalHabitId: input.historicalHabitId,
             ...(input.note !== undefined ? { note: input.note } : {}), ...(input.progress ? { progress: true } : {}), ...(input.expectedTotal !== undefined ? { expectedTotal: input.expectedTotal } : {}), ...(input.mode === "edit-record" ? { recordId: input.recordId, expectedSnapshot: input.expectedSnapshot } : {}) },
        }, index);
      }
      if (input.mode === "supplement" || input.mode === "extra") {
        // Supplement/extra entries accumulate; explicit quantity bindings complete habits.
        return writeDailyFact(store, {
          date: input.date, operationId, expectedValue: expected,
          fact: { kind: "quantity", name: input.id, value: input.value, mode: input.mode },
        }, index);
      }
      throw new FactInputError("Invalid quantity mode");
    }
    case "event":
      return writeDailyFact(store, {
        date: input.date, operationId,
        fact: {
          kind: "event", action: input.action, id: input.id, type: input.type, title: input.title,
          start: input.start, end: input.end, people: input.people, note: input.note, fromDate: input.fromDate, goalId: input.goalId, goalRel: input.goalRel,
        },
      }, index);
  }
}
