import { expect, it } from "vitest";
import { stopProcessGroup } from "../../server/dsh-process-group.mjs";

it("only acknowledges a process group after ESRCH, not just leader exit", async () => {
  let exists = true;
  const signals: Array<string | number> = [];
  const stopped = stopProcessGroup(123, {
    kill: (_pid: number, signal?: string | number) => {
      if (signal !== undefined) signals.push(signal);
      if (signal === "SIGTERM") setTimeout(() => { exists = false; }, 10);
      if (!exists) throw Object.assign(new Error("gone"), { code: "ESRCH" });
      return true;
    }, waitMs: 100, pollMs: 1,
  });
  expect(exists).toBe(true);
  await stopped;
  expect(exists).toBe(false);
  expect(signals).toContain(0);
});
it("a live or uninspectable group times out without claiming it stopped", async () => {
  await expect(stopProcessGroup(123, { kill: () => true, waitMs: 5, pollMs: 1 })).rejects.toThrow("not confirmed");
  await expect(stopProcessGroup(123, { kill: () => { throw Object.assign(new Error("denied"), { code: "EPERM" }); }, waitMs: 5 })).rejects.toThrow("denied");
});

it("escalates to SIGKILL when SIGTERM does not stop the group", async () => {
  const signals: Array<string | number> = [];
  let exists = true;
  await stopProcessGroup(123, {
    kill: (_pid: number, signal?: string | number) => {
      if (signal !== undefined) signals.push(signal);
      if (signal === "SIGKILL") setTimeout(() => { exists = false; }, 5);
      if (!exists) throw Object.assign(new Error("gone"), { code: "ESRCH" });
      return true;
    },
    waitMs: 10,
    killAfterMs: 50,
    pollMs: 1,
  });
  expect(signals).toContain("SIGTERM");
  expect(signals).toContain("SIGKILL");
});
