import { randomUUID } from "node:crypto";
import sharp from "sharp";
import type { VaultStore } from "../vault/store";
import { type AchievementImage, textImage, parsePhotoCrop } from "./image";

export async function storeImage(
  store: VaultStore,
  input: unknown,
  title: string,
  note = "",
): Promise<AchievementImage> {
  if (input === undefined) return textImage(title, note);
  if (!input || typeof input !== "object") throw new Error("非法的成就图片");
  const value = input as Record<string, unknown>;
  if (value.mode === "text") {
    return textImage(title, note, value.color);
  }
  if (
    value.mode !== "photo" ||
    typeof value.data !== "string" ||
    typeof value.name !== "string" ||
    typeof value.mime !== "string"
  )
    throw new Error("请上传一张图片");
  if (
    value.data.length > 14 * 1024 * 1024 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value.data)
  )
    throw new Error("图片数据非法或超过 10MB");
  const crop = parsePhotoCrop(value.crop);
  const data = Buffer.from(value.data, "base64");
  if (!data.length || data.length > 10 * 1024 * 1024)
    throw new Error("图片超过 10MB");
  const formats: Record<string, string> = {
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  };
  let format: string;
  try {
    const decoder = sharp(data, {
      limitInputPixels: 40000000,
      failOn: "warning",
    });
    const metadata = await decoder.metadata();
    format = metadata.format ?? "";
    if (
      !formats[format] ||
      formats[format] !== value.mime ||
      (metadata.pages ?? 1) > 1
    )
      throw new Error("format");
    await decoder.stats();
  } catch {
    throw new Error(
      "请选择有效的静态 JPEG、PNG 或 WebP 图片（不超过 4000 万像素）",
    );
  }
  const ext = format === "jpeg" ? "jpg" : format;
  const path = await store.writeBinaryUnique(
    `Personal/Attachments/Achievements/${randomUUID()}.${ext}`,
    data,
  );
  const name =
    value.name.replace(/[\\/\x00-\x1f]/g, "").slice(0, 180) ||
    `achievement.${ext}`;
  return { mode: "photo", path, name, crop };
}
