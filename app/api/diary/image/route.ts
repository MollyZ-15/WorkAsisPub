import { isValidDate } from "@/lib/habits/view";
import { dailyRel } from "@/lib/vault/daily";
import { serveMarkdownImage } from "@/lib/vault/markdown-image";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const date = new URL(request.url).searchParams.get("date") ?? "";
  if (!isValidDate(date)) {
    return Response.json({ error: "Invalid diary date" }, { status: 400, headers: {
      "Cache-Control": "private, no-cache, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    } });
  }
  return serveMarkdownImage(request, dailyRel(date));
}
