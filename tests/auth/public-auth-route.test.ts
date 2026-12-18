import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const origin = "https://life.example.com";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("AUTH_URL", origin);
  vi.stubEnv("AUTH_SECRET", "domain-route-regression-secret-at-least-32-characters");
  vi.stubEnv("AUTH_PASSWORD_HASH", "configured-password-hash");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Auth.js routes behind the public gateway", () => {
  it("serves real provider metadata using the forwarded HTTPS origin", async () => {
    const { GET } = await import("@/app/api/auth/[...nextauth]/route");
    const request = new NextRequest("http://127.0.0.1:3000/api/auth/providers", {
      headers: {
        host: "life.example.com",
        "x-forwarded-host": "life.example.com",
        "x-forwarded-proto": "https",
      },
    });

    const response = await GET(request);
    expect(response.status).toBe(200);
    const providers = await response.json();
    expect(providers.credentials.signinUrl).toBe(`${origin}/api/auth/signin/credentials`);
    expect(providers.credentials.callbackUrl).toBe(`${origin}/api/auth/callback/credentials`);
  });

  it("passes POST requests to Auth.js while keeping login redirects on the public origin", async () => {
    const { POST } = await import("@/app/api/auth/[...nextauth]/route");
    const request = new NextRequest("http://127.0.0.1:3000/api/auth/callback/credentials", {
      method: "POST",
      headers: {
        host: "life.example.com",
        "x-forwarded-host": "life.example.com",
        "x-forwarded-proto": "https",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ password: "not-a-real-password" }),
    });

    // Missing CSRF must be rejected by Auth.js, rather than crashing in the adapter.
    const response = await POST(request);
    expect(response.status).toBe(302);
    expect(new URL(response.headers.get("location")!).origin).toBe(origin);
    expect(new URL(response.headers.get("location")!).searchParams.get("error")).toBe("MissingCSRF");
  });
});
