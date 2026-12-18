import { relForReviewId } from "@/lib/review/data";
import { serveMarkdownImage } from "@/lib/vault/markdown-image";
import { parseDomainFilter } from "@/lib/mode";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const domain = parseDomainFilter(new URL(request.url).searchParams.get("domain"));
  if (domain === null || domain === "all")
    return Response.json({ error: "Invalid domain" }, { status: 400 });
  let noteRel: string;
  try {
    noteRel = relForReviewId(new URL(request.url).searchParams.get("id") ?? "", domain);
  } catch {
    return Response.json({ error: "Invalid review id" }, { status: 400, headers: {
      "Cache-Control": "private, no-cache, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    } });
  }
  return serveMarkdownImage(request, noteRel);
}
