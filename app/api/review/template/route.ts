import { VaultStore } from "@/lib/vault/store";
import { vaultPath } from "@/lib/env";
import { writeTemplate } from "@/lib/review/template";
import { parseDomainFilter } from "@/lib/mode";

/** PUT /api/review/template { kind, content } — 改模板,下次生成按新模板。 */
export async function PUT(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const { kind, content, domain: rawDomain } = (body ?? {}) as Record<string, unknown>;
  if (kind !== "week" && kind !== "month" && kind !== "year") {
    return Response.json({ error: "kind 须为 week / month / year" }, { status: 400 });
  }
  if (typeof content !== "string" || content.trim() === "") {
    return Response.json({ error: "模板内容不能为空" }, { status: 400 });
  }
  const domain = parseDomainFilter(rawDomain);
  if (domain === null || domain === "all")
    return Response.json({ error: "Invalid domain" }, { status: 400 });
  await writeTemplate(new VaultStore(vaultPath()), kind, content, domain);
  return Response.json({ ok: true });
}
