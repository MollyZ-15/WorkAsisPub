/** Only the DSH page is transformed; upstream bundles remain byte-for-byte intact. */
import { httpSocketAdapter } from "./dsh-http-client.mjs";
function mounted(value) {
  return value.startsWith("/") &&
    !value.startsWith("//") &&
    value !== "/dsh" &&
    !value.startsWith("/dsh/")
    ? `/dsh${value}`
    : value;
}

export function prefixHtml(html) {
  const attributes = html.replace(
    /\b(src|href)=(['"])(\/[^'"<>]*)\2/g,
    (_all, attr, quote, value) => `${attr}=${quote}${mounted(value)}${quote}`,
  );
  // DSH renders this global with JSON.stringify. Parse only its typed URL fields;
  // never search/replace arbitrary JavaScript or user-generated content.
  const boot = attributes.replace(
    /(<script>globalThis\["__DSH_BOOT__"\]\s*=\s*)([\s\S]*?)(<\/script>)/g,
    (_all, before, json, after) => {
      const graph = JSON.parse(json.trim().replace(/;$/, ""));
      for (const rows of [graph.entries, graph.batches]) {
        if (Array.isArray(rows))
          for (const row of rows)
            if (typeof row.url === "string") row.url = mounted(row.url);
      }
      return `${before}${JSON.stringify(graph).replaceAll("<", "\\u003c")}${after}`;
    },
  );
  return boot.replace(
    /<head\b[^>]*>/i,
    (head) => `${head}<script src="/dsh/workasis-prefix.js"></script>`,
  );
}

export function prefixHeaders(headers) {
  const result = { ...headers };
  if (typeof result.location === "string")
    result.location = mounted(result.location);
  if (Array.isArray(result["set-cookie"]))
    result["set-cookie"] = result["set-cookie"].map((cookie) => {
      if (!cookie.startsWith("dsh-auth-")) return cookie;
      return /;\s*Path=/i.test(cookie)
        ? cookie.replace(/;\s*Path=[^;]*/i, "; Path=/dsh/")
        : `${cookie}; Path=/dsh/`;
    });
  return result;
}

export const prefixScript = `(() => {
  const nativeFetch = globalThis.fetch.bind(globalThis);
  const relocate = value => {
    const url = new URL(String(value), location.href);
    const peer = new URL(location.origin);
    const same = url.host === peer.host && (url.protocol === peer.protocol || (url.protocol === 'wss:' && peer.protocol === 'https:') || (url.protocol === 'ws:' && peer.protocol === 'http:'));
    if (same && url.pathname !== '/dsh' && !url.pathname.startsWith('/dsh/')) url.pathname = '/dsh' + url.pathname;
    return url.href;
  };
  globalThis.fetch = (input, init) => {
    if (input instanceof Request) {
      const url = relocate(input.url);
      return nativeFetch(url === input.url ? input : new Request(url, input), init);
    }
    return nativeFetch(relocate(input), init);
  };
  ${httpSocketAdapter}
  if (globalThis.EventSource) {
    const NativeEvents = globalThis.EventSource;
    globalThis.EventSource = class extends NativeEvents {
      constructor(url, options) { super(relocate(url), options); }
    };
  }
  globalThis.__DSH_TRANSPORT__ = {
    ...globalThis.__DSH_TRANSPORT__,
    loadBundle: url => new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = relocate(url);
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('DSH bundle failed to load'));
      document.head.append(script);
    }),
  };
})();`;
