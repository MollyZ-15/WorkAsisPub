import { bbdcService, bbdcVault } from "@/lib/bbdc/runtime";
import { readHabitDefs } from "@/lib/habits/definitions";
import { readQuantityDefs } from "@/lib/quantities/definitions";
import { VaultStore } from "@/lib/vault/store";
import { BindingError } from "@/lib/bbdc/service";
import { UserIdError } from "@/lib/bbdc/native";
import { isSameOrigin } from "@/lib/same-origin";

export const runtime = "nodejs";
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
export async function GET() {
  try {
    const store = new VaultStore(bbdcVault());
    return json({
      ...bbdcService().status(),
      habits: (await readHabitDefs(store)).filter(h => !h.archived && !h.deleted).map(h => ({ id: h.id, name: h.name })),
      quantities: (await readQuantityDefs(store)).filter(q => !q.archived).map(q => ({ id: q.id, name: q.name })),
    });
  } catch { return json({ error: "读取不背单词状态失败。" }, 503); }
}
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return json({ error: "不允许跨站请求。" }, 403);
  let body: Record<string, unknown>;
  try {
    const raw: unknown = await request.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error();
    body = raw as Record<string, unknown>;
  } catch { return json({ error: "请求体须为 JSON 对象。" }, 400); }
  try {
    const service = bbdcService();
    if (body.action === "bind") {
      if (typeof body.habit !== "string" || typeof body.quantity !== "string") return json({ code: "invalid_binding", error: "必须提供 habit 和 quantity。" }, 400);
      return json(await service.bind({ habit: body.habit, quantity: body.quantity }));
    }
    if (body.action === "configure") {
      return json(await service.configureUserId(body.userId));
    }
    if (body.action === "disconnect") return json(await service.disconnect());
    if (body.action === "diagnose") {
      const result = await service.diagnose();
      return json(result, result.success ? 200 : 502);
    }
    if (body.action === "sync") {
      const result = await service.sync();
      return json(result, result.failure ? 502 : 200);
    }
    if (body.action === "confirm") {
      if (typeof body.token !== "string" || typeof body.habit !== "string" || (body.since !== undefined && typeof body.since !== "string") || (body.owner !== undefined && typeof body.owner !== "string")) return json({ error: "确认参数无效。" }, 400);
      if (typeof body.quantity !== "string") return json({ code: "invalid_binding", error: "必须明确选择写入数量。" }, 400);
      return json(await service.confirm({ token: body.token, habit: body.habit, quantity: body.quantity, since: body.since as string | undefined, owner: body.owner as string | undefined }));
    }
    return json({ error: "未知操作。" }, 400);
  } catch (error) {
    if (error instanceof UserIdError) return json({ code: "invalid_user_id", error: error.message }, 400);
    if (error instanceof BindingError) return json({ code: error.code, error: error.message }, error.code === "invalid_binding" ? 400 : 409);
    // Never return arbitrary SQLite, filesystem, fetch or credential-bearing errors.
    return json({ error: "操作未完成：请检查必填项、预览有效期和退避时间；如操作正在进行，请稍后重试。" }, 409);
  }
}
