import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock("@/auth", () => ({ signIn: mocks.signIn }));
import { authenticate } from "@/app/login/actions";

beforeEach(() => {
  mocks.signIn.mockReset().mockResolvedValue("https://life.example.com/");
});

it.each([
  ["/?vault=MyVault&file=Personal%2FNotes%2F预算.md", "/?vault=MyVault&file=Personal%2FNotes%2F%E9%A2%84%E7%AE%97.md"],
  ["/oauth/manage", "/oauth/manage"],
  ["https://untrusted.test/", "/"],
  ["//untrusted.test/", "/"],
  ["/api/auth/logout", "/"],
])("keeps login on the current origin for %s", async (callbackUrl, expected) => {
  const data = new FormData();
  data.set("password", "test-password");
  data.set("callbackUrl", callbackUrl);
  const result = await authenticate({ error: null }, data);
  expect(mocks.signIn).toHaveBeenCalledWith("credentials", expect.objectContaining({ redirect: false }));
  expect(result).toEqual({ error: null, redirectTo: expected });
});
