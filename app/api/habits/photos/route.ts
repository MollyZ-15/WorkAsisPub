import { attachmentUrl } from "@/lib/vault/attachment-url";
import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "@/lib/vault/daily";
import {
  extForMime,
  MAX_PHOTO_BYTES,
  saveHabitPhoto,
} from "@/lib/vault/attachments";
import { isValidDate } from "@/lib/habits/view";

import { vaultPath } from "@/lib/env";

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}


/** GET /api/habits/photos?date=YYYY-MM-DD — 当日打卡照片列表。 */
export async function GET(request: Request) {
  const d = new URL(request.url).searchParams.get("date");
  const date = d === null ? dayjs().format("YYYY-MM-DD") : d;
  if (!isValidDate(date)) return badRequest("date 格式须为 YYYY-MM-DD");

  const media = await new DailyNotes(new VaultStore(vaultPath())).readMedia(
    date
  );
  return Response.json({
    date,
    media: media.map((m) => ({ ...m, url: attachmentUrl(m.path) })),
  });
}

/**
 * POST /api/habits/photos — 上传一张打卡照片（multipart/form-data）。
 * 字段：file（图片）、habit（习惯名）、date（YYYY-MM-DD，可补过去日期）。
 * 照片落 Personal/Attachments/Habits/YYYY/MM/ 并嵌入当日笔记 media 区块。
 */
export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return badRequest("请求体须为 multipart/form-data");
  }

  const file = form.get("file");
  const habit = form.get("habit");
  const d = form.get("date");

  if (file === null || typeof file === "string" || file.size === 0) {
    return badRequest("缺少照片文件");
  }
  if (typeof habit !== "string" || habit.trim() === "") {
    return badRequest("habit 不能为空");
  }
  const date = typeof d === "string" && d !== "" ? d : dayjs().format("YYYY-MM-DD");
  if (!isValidDate(date)) return badRequest("date 格式须为 YYYY-MM-DD");
  if (extForMime(file.type) === null) {
    return badRequest(`不支持的图片类型: ${file.type || "未知"}`);
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return badRequest("照片超过 10MB 上限");
  }

  const rel = await saveHabitPhoto(new VaultStore(vaultPath()), {
    date,
    habit: habit.trim(),
    mime: file.type,
    data: new Uint8Array(await file.arrayBuffer()),
  });
  return Response.json({ path: rel, url: attachmentUrl(rel) });
}
