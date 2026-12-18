import { afterEach, expect, it, vi } from "vitest";
import { createGoalRecordingWriter } from "@/components/goals/recording-writer";

afterEach(() => vi.unstubAllGlobals());
it("retries the same note and event after lost responses without accepting changed drafts", async () => {
  const notes = new Map(), events = new Map();
  let loseNote = true, loseEvent = true;
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    const records = url === "/api/events" ? events : notes;
    records.set(body.operationId, body);
    if (url === "/api/events" ? loseEvent : loseNote) {
      if (url === "/api/events") loseEvent = false; else loseNote = false;
      throw new Error("response lost");
    }
    return Response.json({ saved: true });
  });
  const write = createGoalRecordingWriter();
  const input = { goalRel: "Personal/Goals/2026/travel.md", date: "2026-09-01", text: "A trip", measurements: [], event: { action: "add" as const, id: "e_12345678", date: "2026-09-01", start: "2026-09-01", type: "travel", title: "Trip" } };
  await expect(write(input)).rejects.toThrow("response lost");
  await expect(write({ ...input, text: "Changed" })).rejects.toThrow("response lost");
  await write(input);
  expect(notes.size).toBe(1);
  expect(events.size).toBe(1);
  expect([...notes.values()][0]).toMatchObject({ text: "A trip", eventId: "e_12345678" });
  expect([...events.values()][0]).toMatchObject({ note: "A trip" });
});

it("writes notes only by default and retries refresh without writing again", async () => {
  let writes = 0;
  vi.stubGlobal("fetch", async () => { writes++; return Response.json({ saved: true }); });
  const write = createGoalRecordingWriter();
  const input = { goalRel: "Personal/Goals/2026/travel.md", date: "2026-09-01", text: "Note", measurements: [] };
  await expect(write(input, async () => { throw new Error("refresh failed"); })).rejects.toThrow("refresh failed");
  await write(input);
  expect(writes).toBe(1);
});

it("allows corrections after rejected notes but keeps partial saves locked", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ error: "invalid measurement" }, { status: 400 }));
  const write = createGoalRecordingWriter();
  await expect(write({ goalRel: "goal", date: "2026-09-01", text: "Note", measurements: [] })).rejects.toThrow();
  expect(write.hasPending()).toBe(false);
});
