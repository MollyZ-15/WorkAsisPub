import { expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import {
  prefixHtml,
  prefixHeaders,
  prefixScript,
} from "../../server/dsh-prefix.mjs";

it("relocates bootstrap script URLs and structured boot manifest before application startup", () => {
  const html =
    '<head><script src="/plugins/??a/client.js&rev=1"></script><script>globalThis["__DSH_BOOT__"] = {"entries":[{"id":"a","url":"/plugins/??a/client.js"}],"batches":[]}</script><script src="./assets/app.js"></script></head>';
  const result = prefixHtml(html);
  expect(result).toContain('src="/dsh/plugins/??a/client.js&rev=1"');
  expect(result).toContain('"url":"/dsh/plugins/??a/client.js"');
  expect(result).toContain('src="./assets/app.js"');
  expect(result.indexOf("/dsh/workasis-prefix.js")).toBeLessThan(
    result.indexOf("/dsh/plugins/"),
  );
});

it("moves only DSH cookies and redirects into the mounted path", () => {
  const headers = prefixHeaders({
    location: "/?x=1",
    "set-cookie": ["dsh-auth-a=x; HttpOnly; Path=/", "other=x; Path=/"],
  });
  expect(headers.location).toBe("/dsh/?x=1");
  expect(headers["set-cookie"]).toEqual([
    "dsh-auth-a=x; HttpOnly; Path=/dsh/",
    "other=x; Path=/",
  ]);
  expect(prefixHeaders({ location: "https://other.example/" }).location).toBe(
    "https://other.example/",
  );
});

it("routes browser RPC, dynamic bundles and WebSockets without changing third-party URLs", async () => {
  const requests: string[] = [];
  const sockets: string[] = [];
  const events: string[] = [];
  const scripts: { src?: string; onload?: () => void }[] = [];
  class Socket {
    constructor(url: string) {
      sockets.push(String(url));
    }
  }
  const context = {
    URL,
    EventTarget,
    Request,
    Headers,
    location: {
      href: "https://work.example/dsh/",
      origin: "https://work.example",
    },
    fetch: async (url: string | Request) => {
      requests.push(typeof url === "string" ? url : url.url);
      return new Response();
    },
    WebSocket: Socket,
    EventSource: class {
      constructor(url: string) {
        events.push(String(url));
      }
    },
    document: {
      createElement: () => ({}),
      head: {
        append: (el: { src?: string; onload?: () => void }) => {
          scripts.push(el);
          el.onload?.();
        },
      },
    },
  };
  runInNewContext(prefixScript, context);
  runInNewContext(
    'fetch(new Request("https://work.example/api/session/create", {method:"POST",body:"{}"})); new WebSocket("wss://work.example/api/other"); new EventSource("/plugins/events"); fetch("https://external.example/api/data"); globalThis.__DSH_TRANSPORT__.loadBundle("/plugins/??x/client.js")',
    context,
  );
  await Promise.resolve();
  expect(requests).toEqual([
    "https://work.example/dsh/api/session/create",
    "https://external.example/api/data",
  ]);
  expect(sockets).toEqual(["wss://work.example/dsh/api/other"]);
  expect(events).toEqual(["https://work.example/dsh/plugins/events"]);
  expect(scripts[0].src).toBe("https://work.example/dsh/plugins/??x/client.js");
});
