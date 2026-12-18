import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VaultStore } from "@/lib/vault/store";
import { setCredential, getCredential } from "@/lib/settings/credentials";

const env = vi.hoisted(() => ({ root: "", db: "", index: "" }));
vi.mock("@/lib/env", () => ({ appDbPath: () => env.db, tryAppDbPath: () => undefined, vaultPath: () => env.root, dbPath: () => env.index }));
import { PUT } from "@/app/api/settings/integrations/[source]/route";
import { syncXunji } from "@/lib/xunji/service";
import { readXunjiState } from "@/lib/xunji/store";
beforeEach(async () => {
  env.root = await mkdtemp(path.join(os.tmpdir(), "xunji-binding-"));
  env.db = path.join(env.root, "app.db"); env.index = path.join(env.root, "index.db");
  await new VaultStore(env.root).updateText("Personal/habits.json", () => JSON.stringify({ habits: [{ id: "h_sport001", name: "Exercise" }] }));
  setCredential(env.db, "xunji", { apiKey: "xjllm_test", habitName: "Exercise" });
});
afterEach(() => rm(env.root, { recursive: true, force: true }));
const bind = (habitId: string) => PUT(new Request("http://localhost/api/settings/integrations/xunji", {
  method: "PUT", body: JSON.stringify({ habitId }),
}), { params: Promise.resolve({ source: "xunji" }) });

const train = { start: 0, end: 30 * 60_000, movements: [{ name: "Run" }] };
const fakeFetch = (async () => new Response(JSON.stringify({ res: { trains: [train] } }), { status: 200 })) as typeof fetch;
const sync = () => syncXunji({
  appDb: env.db, store: new VaultStore(env.root), index: env.index,
  force: true, fetchImpl: fakeFetch, sleep: async () => {},
});
it("invalidates name bindings and accepts only a defined habit ID", async () => {
  // 仅有旧 habitName 不算绑定:pending,不拉取不打卡
  expect((await sync()).state).toBe("pending");
  expect((await bind("h_missing1")).status).toBe(404);
  expect((await bind("h_sport001")).status).toBe(200);
  expect(getCredential(env.db, "xunji")).toMatchObject({ habitId: "h_sport001" });
  expect((await sync()).state).toBe("ok");
  expect(readXunjiState(env.db).lastResult).toBe("checked_in");
});
