import { appDbPath } from "@/lib/env";
import { setCredential } from "@/lib/settings/credentials";
import { listNotebooks, WereadAuthError } from "@/lib/weread/client";
import { pollLogin, startLogin, type WereadLoginStatus } from "@/lib/weread/login";

/**
 * POST /api/settings/integrations/weread/login — 创建扫码会话,
 * 返回 { uid, confirmUrl }(前端把 confirmUrl 渲染成二维码)。
 *
 * GET .../login?uid= — 长轮询扫码状态(waiting/confirmed/expired/
 * failed);confirmed 时 cookie 已写入凭据存储并通过 weread 接口
 * 验证,同步立即可用。
 */
export async function POST() {
  try {
    const session = await startLogin();
    return Response.json(session);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502 }
    );
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const uid = url.searchParams.get("uid") ?? "";
  if (uid.trim() === "") {
    return Response.json({ error: "缺少 uid" }, { status: 400 });
  }

  const result = await pollLogin(uid);
  if (result.status !== "confirmed" || result.cookie === undefined) {
    return Response.json(result);
  }

  try {
    await listNotebooks(result.cookie);
  } catch (err) {
    if (err instanceof WereadAuthError) {
      return Response.json({ status: "failed", message: "登录态验证失败,请重试" });
    }
    // 网络抖动不阻断:cookie 已拿到,入库让状态灯自己校验
  }
  setCredential(appDbPath(), "weread", { cookie: result.cookie });
  return Response.json({ status: "confirmed" });
}
