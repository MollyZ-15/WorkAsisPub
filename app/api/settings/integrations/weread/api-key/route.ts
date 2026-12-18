import { appDbPath } from "@/lib/env";
import { apiKeyStatus, diagnoseApiKey } from "@/lib/weread/diagnostics";
import { isSameOrigin } from "@/lib/same-origin";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export function GET() {
  try { return Response.json(apiKeyStatus(appDbPath()), { headers }); }
  catch { return Response.json({ error: "无法读取连接状态。" }, { status: 500, headers }); }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request, { allowMissingOrigin: true })) {
    return Response.json({ error: "不允许跨站请求。" }, { status: 403, headers });
  }
  let body: unknown;
  try { body = await request.json(); }
  catch { return Response.json({ error: "请求须为 JSON。" }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "请求格式无效。" }, { status: 400, headers });
  }
  const key = (body as Record<string, unknown>).key;
  if (key !== undefined && (typeof key !== "string" || !/^wrk-[\x21-\x7e]{1,1020}$/.test(key.trim()))) {
    return Response.json({ error: "请粘贴官方提供的完整 wrk- API Key。" }, { status: 400, headers });
  }
  try {
    const result = await diagnoseApiKey(appDbPath(), typeof key === "string" ? key.trim() : undefined);
    return Response.json(result, { status: result.status, headers });
  } catch {
    return Response.json({ error: "诊断或保存失败，请稍后重试。" }, { status: 500, headers });
  }
}
