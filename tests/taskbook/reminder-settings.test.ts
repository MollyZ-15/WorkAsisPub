import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { hiddenCalendarReminders, setCalendarReminderHidden } from "@/lib/settings/reminders";
const dir = mkdtempSync(path.join(tmpdir(), "reminders-"));
const db = path.join(dir, "app.db");
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: {} })) }));
vi.mock("@/lib/env", () => ({ appDbPath: () => db }));
afterEach(() => vi.clearAllMocks());
it("persists per-item hides and restores without overwriting other IDs", () => {
  setCalendarReminderHidden(db, "one", true);
  setCalendarReminderHidden(db, "two", true);
  setCalendarReminderHidden(db, "one", false);
  expect(hiddenCalendarReminders(db)).toEqual(["two"]);
});
it("authenticates and validates the settings API before writing", async () => {
  const { GET, PUT } = await import("@/app/api/settings/reminders/route");
  const { auth } = await import("@/auth");
  const request = (body: unknown) => new Request("http://localhost/api/settings/reminders", { method: "PUT", body: JSON.stringify(body) });
  expect((await PUT(request({ id: "three", hidden: true }))).status).toBe(200);
  expect(await (await GET()).json()).toEqual({ hidden: ["three", "two"] });
  for (const body of [{ id: "", hidden: true }, { id: "three", hidden: "yes" }, { id: "three", hidden: false, extra: true }]) expect((await PUT(request(body))).status).toBe(400);
  vi.mocked(auth).mockResolvedValueOnce(null as never);
  expect((await PUT(request({ id: "three", hidden: false }))).status).toBe(401);
  expect(hiddenCalendarReminders(db)).toContain("three");
  rmSync(dir, { recursive: true, force: true });
});
