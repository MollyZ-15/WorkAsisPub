export function safeLoginReturn(value: unknown): string {
  if (typeof value !== "string") return "/";
  try {
    const url = new URL(value, "https://workasis.invalid");
    const allowed = ["/", "/oauth/authorize", "/oauth/manage"];
    return url.origin === "https://workasis.invalid" && allowed.includes(url.pathname)
      ? `${url.pathname}${url.search}`
      : "/";
  } catch {
    return "/";
  }
}
