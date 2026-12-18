import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST as journalPost } from "@/app/api/goals/journal/route";
import { POST as eventPost } from "@/app/api/events/route";
import { createGoalRecordingWriter } from "@/components/goals/recording-writer";
import { readGoalJournal, writeGoalJournal } from "@/lib/goals/journal";
import { VaultStore } from "@/lib/vault/store";
import { countEvents } from "@/lib/stats/events";
import { parseGoal } from "@/lib/goals/goals";
import { dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter } from "@/lib/vault/frontmatter";

let root: string;
const goalRel = "Personal/Goals/2026/travel.md";
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "goal-recording-"));
  vi.stubEnv("VAULT_PATH", root);
  vi.stubEnv("DATABASE_PATH", path.join(root, "index.db"));
  await new VaultStore(root).createIfMissing(goalRel, "---\ntitle: Travel\nmetric: { source: 'event:travel', target: 2 }\n---\n");
});
afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

it("writes one backfilled note and one counted event through real routes despite lost event response", async () => {
  let loseResponse = true;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = new Request(`http://test${url}`, { ...init, headers: { "Content-Type": "application/json", origin: "http://test" } });
    const response = await (url === "/api/events" ? eventPost(request) : journalPost(request));
    if (url === "/api/events" && loseResponse && response.ok) { loseResponse = false; throw new Error("lost event response"); }
    return response;
  });
  const write = createGoalRecordingWriter();
  const input = { goalRel, date: "2026-09-01", text: "Trip notes", measurements: [{ name: "distance", value: 12, unit: "km" }], event: { action: "add" as const, id: "e_12345678", date: "2026-09-01", start: "2026-09-01", end: "2026-09-03", type: "travel", title: "Trip", people: ["Friend"] } };
  await expect(write(input)).rejects.toThrow("lost event response");
  await write(input);
  const journal = await readGoalJournal(new VaultStore(root), goalRel);
  expect(journal.entries).toHaveLength(1);
  expect(journal.entries[0]).toMatchObject({ date: "2026-09-01", eventId: "e_12345678", eventType: "travel", measurements: input.measurements });
  expect(countEvents(path.join(root, "index.db"), ["travel"], "2026-01-01", "2026-12-31")).toBe(1);
  const owner = parseGoal(goalRel, await new VaultStore(root).readFile(goalRel)).taskbookGoalId;
  expect(owner).toMatch(/^g_/);
  expect(journal.entries[0]).toMatchObject({ eventStart: "2026-09-01", eventEnd: "2026-09-03" });
  expect(parseFrontmatter(await new VaultStore(root).readFile(dailyRel("2026-09-01"))).data.events).toEqual([expect.objectContaining({ goalId: owner })]);
});

it("links future event ranges to today's note, and preserves ownership when moving an event", async () => {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (url === "/api/events" ? eventPost : journalPost)(new Request(`http://test${url}`, { ...init, headers: { "Content-Type": "application/json", origin: "http://test" } })));
  const store = new VaultStore(root);
  await createGoalRecordingWriter()({ goalRel, date: "2026-09-01", text: "Holiday", measurements: [], event: { action: "add", id: "e_future12", date: "2999-10-01", start: "2999-10-01", end: "2999-10-07", type: "travel", title: "Holiday" } });
  expect((await readGoalJournal(store, goalRel)).entries[0]).toMatchObject({ date: "2026-09-01", eventStart: "2999-10-01", eventEnd: "2999-10-07" });
  const request = () => new Request("http://test/api/events", { method: "POST", headers: { origin: "http://test", "Content-Type": "application/json" }, body: JSON.stringify({ operationId: "move", action: "update", id: "e_future12", date: "2999-10-02", start: "2999-10-02", fromDate: "2999-10-01", type: "travel", title: "Holiday" }) });
  const response = await eventPost(request());
  expect(response.status).toBe(200);
  expect((await eventPost(request())).status).toBe(200);
  expect(parseFrontmatter(await store.readFile(dailyRel("2999-10-02"))).data.events).toEqual([expect.objectContaining({ goalId: parseGoal(goalRel, await store.readFile(goalRel)).taskbookGoalId })]);
  const entry = (await readGoalJournal(store, goalRel)).entries[0];
  await writeGoalJournal(store, { action: "delete", goalRel, date: entry.date, blockId: entry.blockId, snapshot: entry.snapshot });
  expect((await readGoalJournal(store, goalRel)).entries).toEqual([]);
  expect(parseFrontmatter(await store.readFile(dailyRel("2999-10-02"))).data.events).toHaveLength(1);
});
