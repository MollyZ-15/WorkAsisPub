import { VaultStore } from "@/lib/vault/store";
import {
  generateGallery,
  listCheckinPhotos,
  MONTH_RE,
  sanitizeGalleryTitle,
  type GalleryPhoto,
} from "@/lib/gallery/gallery";
import { ATTACHMENTS_ROOT } from "@/lib/vault/attachments";
import { attachmentUrl } from "@/lib/vault/attachment-url";
import { vaultPath } from "@/lib/env";

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/**
 * GET /api/gallery?month=YYYY-MM&habit=习惯名 — 打卡照片汇总(均可选过滤),
 * 按日期升序;不带参数返回全部。
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const month = params.get("month");
  const habit = params.get("habit");
  if (month !== null && !MONTH_RE.test(month)) {
    return badRequest("month 格式须为 YYYY-MM");
  }

  const photos = await listCheckinPhotos(new VaultStore(vaultPath()), {
    ...(month !== null ? { month } : {}),
    ...(habit !== null && habit !== "" ? { habit } : {}),
  });
  return Response.json({
    photos: photos.map((p) => ({ ...p, url: attachmentUrl(p.path) })),
  });
}

/**
 * POST /api/gallery — 生成画册。body: { title, photos: [{date, path, habit?}] }。
 * 只允许引用 Personal/Attachments/ 下的照片;写 Gallery/<标题>.md(重名加序号)。
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  if (typeof body !== "object" || body === null) return badRequest("请求体须为对象");
  const { title, photos } = body as { title?: unknown; photos?: unknown };

  if (typeof title !== "string" || sanitizeGalleryTitle(title) === "") {
    return badRequest("画册标题不能为空");
  }
  if (!Array.isArray(photos) || photos.length === 0) {
    return badRequest("至少选择一张照片");
  }

  const items: GalleryPhoto[] = [];
  for (const p of photos as unknown[]) {
    if (typeof p !== "object" || p === null) return badRequest("photos 条目须为对象");
    const { date, path: rel, habit } = p as Record<string, unknown>;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return badRequest("photos.date 格式须为 YYYY-MM-DD");
    }
    if (
      typeof rel !== "string" ||
      !rel.startsWith(`${ATTACHMENTS_ROOT}/`) ||
      rel.includes("]") ||
      rel.includes("\n")
    ) {
      return badRequest(`非法的照片路径: ${String(rel)}`);
    }
    items.push({
      date,
      path: rel,
      ...(typeof habit === "string" && habit !== "" ? { habit } : {}),
    });
  }

  const rel = await generateGallery(new VaultStore(vaultPath()), {
    title,
    photos: items,
  });
  return Response.json({ path: rel });
}
