import { afterEach, expect, it, vi } from "vitest";
import { createHabitFactWriter } from "@/lib/habits/client-facts";
afterEach(() => vi.unstubAllGlobals());
it("sends note-only clearing without completion and retries the same receipt after refresh failure", async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ ok: true });
  });
  const write = createHabitFactWriter();
  const input = { name: "h_old", date: "2026-09-01", noteOnly: true as const, note: "" };
  await expect(write(input, async () => { throw new Error("refresh failed"); })).rejects.toThrow("refresh failed");
  await expect(write({ ...input, noteOnly: false } as never)).rejects.toThrow("Previous habit action");
  await write(input);
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toEqual({ ...input, operationId: expect.any(String) });
  expect(bodies[1]).toEqual(bodies[0]);
});
