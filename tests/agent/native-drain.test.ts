import { expect, it } from "vitest";
import { drainNativeWork } from "../../server/dsh-plugin/drain.mjs";

it("clears inbox, waits maintenance and job resource release, not just running=false", async () => {
  let cleared = false;
  let released = false;
  const agent = { session: { id: "a" }, cancel(_cause: unknown, options: { keepInbox: boolean }) { cleared = !options.keepInbox; }, async whenIdle() { expect(released).toBe(true); } };
  await drainNativeWork({ agents: { list: () => [agent] }, jobs: {
    list: (owner: unknown) => owner ? [{ id: "bash-1", ownerSession: "a", status: "running" }] : [],
    kill() { expect(cleared).toBe(true); },
    async wait() { released = true; return { status: "killed" }; },
  } }, ["a"]);
  expect(released).toBe(true);
});
it.each(["running", "failed"])("session drain ignores unrelated unowned %s jobs returned by list(agent)", async status => {
  const killed: string[] = [];
  const agent = { session: { id: "a" }, cancel() {}, async whenIdle() {} };
  await drainNativeWork({ agents: { list: () => [agent] }, jobs: {
    list: () => [{ id: "unowned", status }, { id: "owned", ownerSession: "a", status: "running" }],
    kill(id: string) { killed.push(id); }, async wait() { return { status: "killed" }; },
  } }, ["a"]);
  expect(killed).toEqual(["owned"]);
});
it("global drain includes unowned jobs exactly once", async () => {
  const killed: string[] = [];
  const agent = { session: { id: "a" }, cancel() {}, async whenIdle() {} };
  await drainNativeWork({ agents: { list: () => [agent] }, jobs: {
    list: () => [{ id: "unowned", status: "running" }],
    kill(id: string) { killed.push(id); }, async wait() { return { status: "killed" }; },
  } }, ["a"], 100, true);
  expect(killed).toEqual(["unowned"]);
});
it("never treats a failed job record as proof of resource release", async () => {
  await expect(drainNativeWork({ agents: { list: () => [] }, jobs: { list: () => [{ status: "failed" }] } }, [], 100, true)).rejects.toThrow("proof");
});
