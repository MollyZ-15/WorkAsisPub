import { expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: (handler: unknown) => handler }));
import proxy, { config } from "@/proxy";

it.each(["GET", "POST"])("protects global and goal journal %s requests at the session boundary", method => {
  const invoke = proxy as unknown as (request: { auth: unknown; method: string; nextUrl: URL }) => Response | undefined;
  for (const query of ["?from=2026-09-14", "?goal=Personal/Goals/2026/example.md"]) {
    const nextUrl = new URL(`http://test/api/goals/journal${query}`);
    expect(config.matcher[0]).toContain("api/auth");
    expect(invoke({ auth: null, method, nextUrl })?.headers.get("location")).toBe("http://test/login");
    expect(invoke({ auth: { user: { id: "owner" } }, method, nextUrl })).toBeUndefined();
  }
});
it.each(["GET", "POST"])("protects integration progress %s requests", method => {
  const invoke = proxy as unknown as (request: { auth: unknown; method: string; nextUrl: URL }) => Response | undefined;
  for (const route of ["/api/library/progress", "/api/quantities/sync?source=fire&pool=personal", "/api/quantities/sync?source=fire&pool=public"]) {
    expect(invoke({ auth: null, method, nextUrl: new URL(`http://test${route}`) })?.headers.get("location")).toBe("http://test/login");
  }
});
