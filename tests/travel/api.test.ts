import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
const session = vi.hoisted(() => ({ loggedIn: true }));
vi.mock("@/auth", () => ({
  auth: async () => (session.loggedIn ? { user: { id: "me" } } : null),
}));
import { GET, POST } from "@/app/api/travel/route";
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "travel-api-"));
  vi.stubEnv("VAULT_PATH", dir);
  session.loggedIn = true;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});
const post = (body: unknown, origin = "http://test") =>
  POST(
    new Request("http://test/api/travel", {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
it("requires authentication and same-origin mutation", async () => {
  session.loggedIn = false;
  expect((await GET(new Request("http://test/api/travel"))).status).toBe(401);
  expect((await post({})).status).toBe(401);
  session.loggedIn = true;
  expect((await post({}, "http://evil.test")).status).toBe(403);
});
it("validates region/date/id and safely persists optional dates and network replays", async () => {
  const input = {
    action: "add",
    regionId: "CHN-1820",
    operationId: "request-1",
  };
  expect((await post({ ...input, date: "2026-02-30" })).status).toBe(400);
  expect((await post({ ...input, regionId: "imaginary" })).status).toBe(400);
  expect((await post({ action: "delete", operationId: "bad" })).status).toBe(
    400,
  );
  expect((await post(input)).status).toBe(200);
  expect((await post(input)).status).toBe(200);
  expect((await post({ ...input, date: "2020-01-01" })).status).toBe(400);
  const data = await (await GET(new Request("http://test/api/travel"))).json();
  expect(data.visits).toHaveLength(1);
  expect(data.visits[0].date).toBe("");
  expect(data.receipts).toBeUndefined();
});
it("searches global province/state names and disambiguates countries", async () => {
  const data = await (
    await GET(new Request("http://test/api/travel?q=Ontario"))
  ).json();
  expect(data.regions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ country: "CAN", english: "Ontario" }),
    ]),
  );
  const china = await (
    await GET(
      new Request(
        "http://test/api/travel?q=" + encodeURIComponent("浙江 中国"),
      ),
    )
  ).json();
  expect(china.regions[0].id).toBe("CHN-1820");
});
