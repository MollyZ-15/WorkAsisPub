import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
vi.mock("server-only", () => ({}));
import { GET, POST } from "@/app/api/weread/import/route";
let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "weread-route-"));
  vi.stubEnv("APP_DB_PATH", path.join(root, "app.db"));
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
});
afterEach(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); await rm(root, { recursive: true, force: true }); });
it("GET is read-only and does not request account data", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  const response = GET();
  expect(await response.json()).toMatchObject({ configured: false, setupAt: null });
  expect(fetcher).not.toHaveBeenCalled();
});
it("rejects cross-origin mutation and malformed selection", async () => {
  expect((await POST(new Request("http://localhost/api/weread/import", { method: "POST", headers: { origin: "https://evil.test" }, body: JSON.stringify({ action: "preview" }) }))).status).toBe(403);
  expect((await POST(new Request("http://localhost/api/weread/import", { method: "POST", body: JSON.stringify({ action: "confirm", ids: [123] }) }))).status).toBe(400);
});
