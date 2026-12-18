/** Return destinations are browsing context, never arbitrary redirects. */
export function safeHabitReturn(from: string | null, returnTo: string | null): string {
  if (from === "home") return "/";
  if (from === "achievements") return "/achievements";
  if (returnTo && /^\/taskbook(?:\?|#|$)/.test(returnTo) && !/[\\\u0000-\u0020\u007f]/.test(returnTo)) {
    const url = new URL(returnTo, "https://local.invalid");
    if (url.origin === "https://local.invalid" && url.pathname === "/taskbook") return returnTo;
  }
  return "/taskbook?workspace=habits";
}
