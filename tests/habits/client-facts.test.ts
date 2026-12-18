import { afterEach, expect, it, vi } from "vitest";
import { createHabitFactWriter } from "@/lib/habits/client-facts";
afterEach(() => vi.unstubAllGlobals());
it("explicitly replays a lost completion independently of refreshed state without applying the opposite intent", async () => {
  const requests: Record<string, unknown>[] = [];
  let committed = false;
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body)); requests.push(body);
    committed = body.done;
    if (requests.length === 1) throw new Error("Lost response");
    return Response.json({ replayed: true });
  });
  const write = createHabitFactWriter();
  await expect(write({ name: "read", date: "2026-01-10", done: true, expectedValue: false })).rejects.toThrow("Lost response");
  expect(committed).toBe(true);
  await expect(write({ name: "read", date: "2026-01-10", done: !committed, expectedValue: committed })).rejects.toThrow(/pending/i);
  expect(write.pendingDates("read")).toEqual(["2026-01-10"]);
  await write.retry("read", "2026-01-10");
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(committed).toBe(true);
  expect(write.pendingDates("read")).toEqual([]);
  await write({ name: "read", date: "2026-01-10", done: false, expectedValue: true });
  expect(requests[2].operationId).not.toBe(requests[0].operationId);
});
it("retains operation and expected state across a lost response, not across completed actions", async () => {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
    requests.push(JSON.parse(options.body));
    if (requests.length === 1) throw new Error("Lost response");
    return Response.json({ replayed: requests.length === 2 });
  }));
  const write = createHabitFactWriter();
  const input = { name: "read", date: "2026-01-10", done: true, expectedValue: false };
  await expect(write(input)).rejects.toThrow("Lost response");
  await expect(write({ ...input, done: false })).rejects.toThrow(/pending/i);
  await write(input);
  await write({ ...input, done: false, expectedValue: true });
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[2].operationId).not.toBe(requests[0].operationId);
  expect(requests[2].done).toBe(false);
});
it("keeps a receipt when only refresh fails", async () => {
  const payloads: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => { payloads.push(options.body); return Response.json({}); }));
  const write = createHabitFactWriter();
  const input = { name: "read", date: "2026-01-10", done: true, expectedValue: true, note: "keep" };
  await expect(write(input, async () => { throw new Error("Refresh failed"); })).rejects.toThrow();
  await write(input);
  expect(payloads[0]).toBe(payloads[1]);
});
