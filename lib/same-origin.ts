export function isSameOrigin(request: Request, { allowMissingOrigin = false } = {}): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  try {
    // TLS may terminate at a proxy. Only server configuration, never forwarded headers, overrides the request URL.
    const url = new URL(process.env.AUTH_URL || request.url);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const origin = request.headers.get("origin");
    return (!origin && allowMissingOrigin) || origin === url.origin;
  } catch {
    // Invalid configuration must fail closed, including for clients without Origin.
    return false;
  }
}
