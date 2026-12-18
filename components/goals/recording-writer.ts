import { createEventFactWriter, type EventFactRequest } from "@/lib/hooks/useEvents";
import type { Measurement } from "@/lib/goals/journal-markdown";

export interface GoalRecordingInput {
  goalRel: string; date: string; text: string; measurements: Measurement[];
  event?: EventFactRequest;
}

/** Freeze both halves until their receipts and the projection refresh succeed. */
export function createGoalRecordingWriter() {
  const writeEvent = createEventFactWriter();
  let pending: { input: GoalRecordingInput; operationId: string; noteSaved: boolean; eventSaved: boolean } | undefined;
  let busy = false;
  const write = async (input: GoalRecordingInput, refresh?: () => Promise<void>) => {
    if (busy) throw new Error("记录正在保存");
    pending ??= { input: structuredClone(input), operationId: crypto.randomUUID(), noteSaved: false, eventSaved: false };
    busy = true;
    try {
      const { event, ...note } = pending.input;
      if (!pending.noteSaved) {
        const response = await fetch("/api/goals/journal", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...note, action: "create", operationId: pending.operationId, ...(event ? { eventId: event.id } : {}) }) });
        const result = await response.json();
        if (!response.ok) {
          if (response.status >= 400 && response.status < 500) pending = undefined;
          throw new Error(result.error ?? "日记保存失败");
        }
        pending.noteSaved = true;
      }
      if (event && !pending.eventSaved) {
        await writeEvent({ ...event, goalRel: note.goalRel, note: note.text });
        pending.eventSaved = true;
      }
      await refresh?.();
      pending = undefined;
    } finally { busy = false; }
  };
  return Object.assign(write, { hasPending: () => pending !== undefined });
}
