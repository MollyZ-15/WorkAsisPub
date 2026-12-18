import { appDbPath, vaultPath } from "@/lib/env";
import { VaultStore } from "@/lib/vault/store";
import { readHabitDefs } from "@/lib/habits/definitions";
import {
  clearCredential,
  getCredential,
  setCredential,
  SOURCES,
  type IntegrationSource,
} from "@/lib/settings/credentials";

/**
 * PUT/DELETE /api/settings/integrations/:source — 凭据写入(立即生效,
 * 覆盖 env)/ 清除(回落 env)。密钥写一次后不再完整返回。
 *
 * 各源字段:
 * - weread:  { cookie }
 * - xunji:   { apiKey, habitId, intervalMinutes }
 * - bbdc:    { cookie }(409:专用弹窗)
 * - calendar:{ username, appPassword }(409:专用弹窗 /api/caldav)
 */

const FIELDS: Record<IntegrationSource, string[]> = {
  weread: ["cookie"],
  xunji: ["apiKey", "habitId", "intervalMinutes"],
  bbdc: ["cookie"],
  calendar: ["username", "appPassword"],
};

const NUMBER_FIELDS = new Set(["intervalMinutes"]);

function sanitize(key: string, value: unknown): unknown {
  if (NUMBER_FIELDS.has(key)) {
    const n = typeof value === "string" ? Number(value) : value;
    return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined;
  }
  if (typeof value !== "string") return undefined;
  return value.trim();
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ source: string }> }
) {
  const { source } = await params;
  if (source === "bbdc") return Response.json({ error: "请使用不背单词专用配置弹窗。" }, { status: 409, headers: { "Cache-Control": "no-store" } });
  if (source === "calendar") return Response.json({ error: "请使用苹果日历专用配置弹窗。" }, { status: 409, headers: { "Cache-Control": "no-store" } });
  if (!SOURCES.includes(source as IntegrationSource)) {
    return Response.json({ error: "未知数据源" }, { status: 404 });
  }
  const allowed = FIELDS[source as IntegrationSource];

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return Response.json({ error: "请求体须为 JSON 对象" }, { status: 400 });
  }

  const db = appDbPath();
  const current = getCredential(db, source as IntegrationSource) ?? {};
  const patch: Record<string, unknown> = {};
  for (const key of allowed) {
    const raw = (body as Record<string, unknown>)[key];
    if (raw === undefined) continue;
    const clean = sanitize(key, raw);
    if (clean === undefined) {
      return Response.json({ error: `字段 ${key} 格式无效` }, { status: 400 });
    }
    if (typeof clean === "string" && clean === "") {
      delete current[key]; // 传空字符串 = 移除该字段(回落 env)
    } else {
      patch[key] = clean;
    }
  }
  const next = { ...current, ...patch };
  if (source === "xunji" && patch.habitId !== undefined &&
      !(await readHabitDefs(new VaultStore(vaultPath()))).some(habit => habit.id === patch.habitId && !habit.deleted)) {
    return Response.json({ error: "Habit does not exist or is deleted; select another habit" }, { status: 404 });
  }
  if (source === "xunji") delete next.habitName;
  if (Object.keys(next).length === 0) clearCredential(db, source as IntegrationSource);
  else setCredential(db, source as IntegrationSource, next);
  return Response.json({ ok: true, configured: Object.keys(next).length > 0 });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ source: string }> }
) {
  const { source } = await params;
  if (source === "bbdc") return Response.json({ error: "请使用不背单词专用配置弹窗断开连接。" }, { status: 409, headers: { "Cache-Control": "no-store" } });
  if (source === "calendar") return Response.json({ error: "请使用苹果日历专用配置弹窗断开连接。" }, { status: 409, headers: { "Cache-Control": "no-store" } });
  if (!SOURCES.includes(source as IntegrationSource)) {
    return Response.json({ error: "未知数据源" }, { status: 404 });
  }
  clearCredential(appDbPath(), source as IntegrationSource);
  return Response.json({ ok: true });
}
