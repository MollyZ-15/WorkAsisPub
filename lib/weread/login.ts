/**
 * 微信读书扫码登录(复刻官方网页端的自有扫码流程,端点细节集中在
 * 本模块,对方改版时只需改这里;失效时设置页保留手动粘贴 cookie 兜底):
 *
 * 1. GET weread.qq.com/api/auth/getLoginUid → {uid};
 * 2. 前端把 https://weread.qq.com/web/confirm?uid=<uid> 渲染成二维码,
 *    微信扫一扫后在手机上确认;
 * 3. 长轮询 GET /api/auth/getLoginInfo?uid=…(服务端最多挂起 ~60s)
 *    → succeed 时带 accessToken/webLoginVid,组装 wr_skey/wr_vid cookie
 *    返回,由调用方入库;logicCode: LOGIN_TIMEOUT 过期 / NEED_OTP 等
 *    双重认证情形按失败处理(引导手动粘贴)。
 */

const LOGIN_UID_URL = "https://weread.qq.com/api/auth/getLoginUid";
const LOGIN_INFO_URL = "https://weread.qq.com/api/auth/getLoginInfo";
const CONFIRM_URL_BASE = "https://weread.qq.com/web/confirm?uid=";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

type FetchImpl = typeof fetch;

export type WereadLoginStatus =
  | "waiting"
  | "confirmed"
  | "expired"
  | "failed";

export interface WereadLoginSession {
  uid: string;
  /** 二维码内容(确认页地址),由前端渲染成二维码图片 */
  confirmUrl: string;
}

export interface WereadLoginPoll {
  status: WereadLoginStatus;
  /** status=confirmed 时给出组装好的 cookie */
  cookie?: string;
  message?: string;
}

const WEREAD_PAGE_HEADERS = {
  "User-Agent": UA,
  Referer: "https://weread.qq.com/",
} as const;

/** 创建扫码会话:取登录 uid,前端自行渲染二维码。 */
export async function startLogin(
  fetchImpl: FetchImpl = fetch
): Promise<WereadLoginSession> {
  const res = await fetchImpl(LOGIN_UID_URL, {
    headers: WEREAD_PAGE_HEADERS,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`获取登录二维码失败: HTTP ${res.status}`);
  const body = (await res.json()) as { uid?: string };
  if (typeof body.uid !== "string" || body.uid === "") {
    throw new Error("获取登录二维码失败: 未返回 uid");
  }
  return { uid: body.uid, confirmUrl: `${CONFIRM_URL_BASE}${body.uid}` };
}

/**
 * 轮询一次扫码状态(长轮询,服务端最多挂起 ~60s;网络超时按 waiting
 * 处理,前端收到响应后稍作间隔再发起下一轮,不要并发轮询同一 uid)。
 */
export async function pollLogin(
  uid: string,
  fetchImpl: FetchImpl = fetch
): Promise<WereadLoginPoll> {
  let body: Record<string, unknown>;
  try {
    const res = await fetchImpl(
      `${LOGIN_INFO_URL}?uid=${encodeURIComponent(uid)}&otp=`,
      { headers: WEREAD_PAGE_HEADERS, signal: AbortSignal.timeout(65000) }
    );
    if (!res.ok) return { status: "failed", message: `轮询失败: HTTP ${res.status}` };
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    // 长轮询超时:无状态变化
    return { status: "waiting" };
  }

  if (body.succeed === true) {
    if (typeof body.accessToken !== "string" || body.webLoginVid === undefined) {
      return { status: "failed", message: "登录成功但响应缺少凭据" };
    }
    return {
      status: "confirmed",
      cookie: `wr_skey=${body.accessToken}; wr_vid=${body.webLoginVid}`,
    };
  }

  switch (body.logicCode) {
    case "LOGIN_TIMEOUT":
      return { status: "expired", message: "二维码已过期,请刷新" };
    case "NEED_OTP":
    case "OTP_EXPIRED":
    case "OTP_NOT_MATCH":
      return {
        status: "failed",
        message: "账号开启了双重认证,请在浏览器登录后手动粘贴 cookie",
      };
    default:
      return {
        status: "failed",
        message: `未知的登录结果: ${String(body.logicCode ?? JSON.stringify(body).slice(0, 80))}`,
      };
  }
}
