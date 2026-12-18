import { auth } from "@/auth";
import { safeLoginReturn } from "@/lib/auth/login-return";

// Next.js 16: middleware.ts 已改名为 proxy.ts（Node.js runtime）。
// 保护除 /login、/api/ingest/*、/api/internal/* 外的所有路由；/api/auth/* 由 matcher 排除。
// /api/internal/* 供 dsh 容器携带 x-dsh-internal 共享密钥调用,路由内自行校验(fail-closed),
// 无会话 cookie,不能走登录重定向。
export default auth((req) => {
  const { pathname } = req.nextUrl;
  const origin = req.nextUrl.origin;
  const isLoggedIn = !!req.auth;
  const isPublic =
    pathname === "/mcp" ||
    pathname.startsWith("/.well-known/") ||
    pathname.startsWith("/oauth/") ||
    pathname === "/login" ||
    // Browsers fetch PWA metadata without session credentials by default.
    pathname === "/manifest.webmanifest" ||
    pathname === "/icons/icon-192.png" ||
    pathname === "/icons/icon-512.png" ||
    pathname.startsWith("/api/ingest") ||
    pathname.startsWith("/api/internal");

  if (!isLoggedIn && !isPublic) {
    return Response.redirect(new URL("/login", origin));
  }
  if (isLoggedIn && pathname === "/login") {
    return Response.redirect(new URL(safeLoginReturn(req.nextUrl.searchParams.get("callbackUrl")), origin));
  }
});

export const config = {
  matcher: ["/((?!api/auth|_next/static|_next/image|favicon.ico).*)"],
};
