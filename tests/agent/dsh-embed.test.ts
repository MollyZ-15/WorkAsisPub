import { expect, it, vi } from "vitest";
import * as embed from "../../lib/agent/dsh-embed";

it("fetches current configuration for each opening and preserves the proxy root request", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ enabled: true, proxyOrigin: "http://localhost:3082", aiSetup: { ready: true, root: "/first" } }))
    .mockResolvedValueOnce(Response.json({ enabled: true, proxyOrigin: "http://localhost:3082", aiSetup: { ready: true, root: "/new # data" } }));
  expect(await embed.loadDshEmbedUrl(fetcher)).toBe("http://localhost:3082/#workasis-root=%2Ffirst&workasis-mode=life");
  expect(await embed.loadDshEmbedUrl(fetcher)).toBe("http://localhost:3082/#workasis-root=%2Fnew+%23+data&workasis-mode=life");
  expect(fetcher).toHaveBeenCalledWith("/api/ai/config", { cache: "no-store" });
});
it("states the opening mode in the hash so the very first RPC already carries it", async () => {
  const config = { enabled: true, proxyOrigin: "http://localhost:3082/", aiSetup: { ready: true, root: "/first" } };
  expect(await embed.loadDshEmbedUrl(async () => Response.json(config), "work"))
    .toBe("http://localhost:3082/#workasis-root=%2Ffirst&workasis-mode=work");
  expect(await embed.loadDshEmbedUrl(async () => Response.json(config), "life"))
    .toContain("workasis-mode=life");
});
it("refuses to embed when the current data directory is not admitted", async () => {
  await expect(embed.loadDshEmbedUrl(async () => Response.json({ enabled: true, aiSetup: { ready: false, error: "paused" } }))).rejects.toThrow("paused");
});
