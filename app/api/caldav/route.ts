import { caldavService } from "@/lib/caldav/runtime";
import { isSameOrigin } from "@/lib/same-origin";

export const runtime = "nodejs";

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function GET() {
  try {
    return json(caldavService().status());
  } catch {
    return json({ error: "读取苹果日历状态失败。" }, 503);
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request))
    return json({ error: "不允许跨站请求。" }, 403);
  let body: Record<string, unknown>;
  try {
    const raw: unknown = await request.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error();
    body = raw as Record<string, unknown>;
  } catch {
    return json({ error: "请求体须为 JSON 对象。" }, 400);
  }
  try {
    const service = caldavService();
    if (body.action === "configure") {
      if (typeof body.username !== "string" || typeof body.appPassword !== "string")
        return json({ error: "必须提供 username 和 appPassword。" }, 400);
      return json(await service.configure({ username: body.username, appPassword: body.appPassword }));
    }
    if (body.action === "diagnose") {
      const result = await service.diagnose();
      return json(result, result.collections ? 200 : 502);
    }
    if (body.action === "select") {
      if (!Array.isArray(body.urls) || body.urls.some((u) => typeof u !== "string"))
        return json({ error: "urls 须为字符串数组。" }, 400);
      return json(await service.select({ urls: body.urls as string[] }));
    }
    if (body.action === "sync") {
      const status = await service.sync();
      return json(status, status.failure ? 502 : 200);
    }
    if (body.action === "disconnect") return json(await service.disconnect());
    if (body.action === "linkItem") {
      if (typeof body.planId !== "string" || body.target !== "event")
        return json({ error: "必须提供 planId 与 target(event)。" }, 400);
      if (
        (body.collectionUrl !== undefined && typeof body.collectionUrl !== "string") ||
        (body.startTime !== undefined && typeof body.startTime !== "string") ||
        (body.durationMinutes !== undefined && typeof body.durationMinutes !== "number")
      )
        return json({ error: "linkItem 参数无效。" }, 400);
      return json(
        await service.linkItem({
          planId: body.planId,
          target: body.target,
          collectionUrl: body.collectionUrl as string | undefined,
          startTime: body.startTime as string | undefined,
          durationMinutes: body.durationMinutes as number | undefined,
        }),
      );
    }
    if (body.action === "unlinkItem") {
      if (typeof body.planId !== "string") return json({ error: "必须提供 planId。" }, 400);
      return json(await service.unlinkItem({ planId: body.planId }));
    }
    return json({ error: "未知操作。" }, 400);
  } catch {
    // 不回传任意 SQLite/文件系统/fetch/带凭据的错误细节。
    return json({ error: "操作未完成:请检查必填项与连接状态;如操作正在进行,请稍后重试。" }, 409);
  }
}
