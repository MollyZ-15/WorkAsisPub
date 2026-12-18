import { describe, expect, it, vi } from "vitest";

// Isolate session decoding/database access; exercise the actual route guard.
vi.mock("@/auth", () => ({ auth: (handler: unknown) => handler }));
import proxy from "../proxy";

const guard = proxy as unknown as (request: {
  nextUrl: URL;
  auth: null | { user: { id: string } };
  headers?: Headers;
}) => Response | undefined;

describe("public PWA metadata", () => {
  it.each(["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"])(
    "serves %s without redirecting credential-free browser requests",
    (pathname) => {
      expect(guard({ nextUrl: new URL(pathname, "http://localhost:3000"), auth: null })).toBeUndefined();
    },
  );

  it.each(["/", "/api/ai/config", "/manifest.webmanifest/private", "/icons/private"])(
    "still protects %s",
    (pathname) => {
      const response = guard({ nextUrl: new URL(pathname, "http://localhost:3000"), auth: null });
      expect(response?.status).toBe(302);
      expect(response?.headers.get("location")).toBe("http://localhost:3000/login");
    },
  );
});
