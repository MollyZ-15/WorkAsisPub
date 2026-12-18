"use client";

import { useId, useRef, useState } from "react";
import {
  type ImageInput,
  type TextImageColor,
  textImage,
  textImageColor,
  TEXT_IMAGE_COLORS,
  DEFAULT_PHOTO_CROP,
  photoCropStyle,
  panPhotoCrop,
  type PhotoCrop,
} from "@/lib/achievements/image";
import AchievementImage from "./AchievementImage";
import { secondaryButton } from "./buttonStyles";

export default function ImageEditor({
  value,
  onChange,
  title,
  note = "",
  date,
  showPreview = true,
  allowPhoto = true,
  onBusyChange,
  disabled = false,
  defaultColor,
}: {
  value: ImageInput;
  onChange: (image: ImageInput) => void;
  title: string;
  note?: string;
  date: string;
  showPreview?: boolean;
  allowPhoto?: boolean;
  onBusyChange?: (busy: boolean) => void;
  disabled?: boolean;
  defaultColor?: TextImageColor;
}) {
  const colorGroup = useId();
  const cropInstructions = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const photo = useRef<HTMLImageElement>(null);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    crop: PhotoCrop;
  } | null>(null);
  const crop =
    value.mode === "photo"
      ? (value.crop ?? DEFAULT_PHOTO_CROP)
      : DEFAULT_PHOTO_CROP;
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  return (
    <fieldset
      disabled={disabled}
      className="my-4 space-y-3 rounded-xl border border-[var(--border)] p-3"
    >
      <legend className="px-1 text-sm font-semibold">成就图片</legend>
      {allowPhoto && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled={reading || value.mode === "text"}
            className={`${secondaryButton} h-6 whitespace-nowrap`}
            onClick={() => {
              onChange(textImage(title, note));
              setError("");
            }}
          >
            使用文字图
          </button>
          <button
            type="button"
            disabled={reading}
            className={`${secondaryButton} h-6 whitespace-nowrap`}
            onClick={() => fileInput.current?.click()}
          >
            选择图片
          </button>
          <input
            ref={fileInput}
            aria-label="选择图片"
            type="file"
            hidden
            disabled={reading}
            accept="image/jpeg,image/png,image/webp"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              setError("");
              if (
                file.size > 10 * 1024 * 1024 ||
                !["image/jpeg", "image/png", "image/webp"].includes(file.type)
              ) {
                setError("请选择 10MB 以内的 JPEG、PNG 或 WebP");
                return;
              }
              setReading(true);
              onBusyChange?.(true);
              try {
                const data = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () =>
                    resolve(String(reader.result).split(",")[1]);
                  reader.onerror = () => reject(new Error("读取图片失败"));
                  reader.readAsDataURL(file);
                });
                const preview = new Image();
                preview.src = `data:${file.type};base64,${data}`;
                await preview.decode();
                if (preview.naturalWidth * preview.naturalHeight > 40000000)
                  throw new Error("图片不能超过 4000 万像素");
                onChange({
                  mode: "photo",
                  data,
                  mime: file.type,
                  name: file.name,
                  crop: { ...DEFAULT_PHOTO_CROP },
                });
              } catch (err) {
                setError(err instanceof Error ? err.message : "无法读取图片");
              } finally {
                setReading(false);
                onBusyChange?.(false);
              }
            }}
          />
        </div>
      )}
      {reading && <p className="text-xs">正在读取图片，请稍候…</p>}
      {value.mode === "text" && (
        <>
          <p className="text-xs text-[var(--muted-foreground)]">
            图片跟随成就标题、小记和日期：{date}。仅预览截短，完整小记会保留。
          </p>
          <fieldset>
            <legend className="mb-2 text-xs font-semibold">图片背景颜色</legend>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(TEXT_IMAGE_COLORS) as TextImageColor[]).map(
                (color) => (
                  <label key={color} className="relative cursor-pointer">
                    <input
                      type="radio"
                      name={colorGroup}
                      value={color}
                      checked={
                        textImageColor(
                          { ...value, color: value.color ?? defaultColor },
                          date,
                        ) === color
                      }
                      onChange={() => onChange({ ...value, color })}
                      className="peer sr-only"
                    />
                    <span className="flex min-h-6 items-center gap-1 rounded-md border border-[var(--border)] px-2 text-[11px] leading-4 font-semibold transition-colors hover:bg-[var(--muted)] peer-checked:border-[var(--primary)] peer-checked:bg-[var(--violet-faint)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--primary)] peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
                      <span
                        aria-hidden="true"
                        className="size-3 rounded-full border border-black/10"
                        style={{ backgroundColor: TEXT_IMAGE_COLORS[color] }}
                      />
                      {
                        {
                          purple: "淡紫",
                          pink: "奶黄",
                          blue: "冰蓝",
                          mauve: "浅绿",
                        }[color]
                      }
                    </span>
                  </label>
                ),
              )}
            </div>
          </fieldset>
        </>
      )}
      {showPreview && (
        <div className="mx-auto max-w-[260px]">
          {value.mode === "text" ? (
            <AchievementImage
              image={textImage(title, note, value.color ?? defaultColor)}
              date={date}
            />
          ) : (
            <>
              <div
                role="group"
                aria-label="照片裁剪位置"
                aria-describedby={cropInstructions}
                aria-disabled={disabled || reading}
                tabIndex={disabled || reading ? -1 : 0}
                className={`relative aspect-[3/2] w-full overflow-hidden rounded-xl bg-[#FAF8F2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] ${disabled || reading ? "" : "touch-none cursor-grab active:cursor-grabbing"}`}
                onKeyDown={(event) => {
                  if (disabled || reading) return;
                  const direction = {
                    ArrowLeft: [1, 0],
                    ArrowRight: [-1, 0],
                    ArrowUp: [0, 1],
                    ArrowDown: [0, -1],
                  }[event.key];
                  if (!direction) return;
                  event.preventDefault();
                  onChange({
                    ...value,
                    crop: {
                      ...crop,
                      x: Math.max(0, Math.min(1, crop.x + direction[0] * 0.01)),
                      y: Math.max(0, Math.min(1, crop.y + direction[1] * 0.01)),
                    },
                  });
                }}
                onPointerDown={(event) => {
                  if (
                    disabled ||
                    reading ||
                    !event.isPrimary ||
                    event.button !== 0 ||
                    !photo.current?.naturalWidth
                  )
                    return;
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  drag.current = {
                    id: event.pointerId,
                    x: event.clientX,
                    y: event.clientY,
                    crop,
                  };
                }}
                onPointerMove={(event) => {
                  const start = drag.current;
                  const img = photo.current;
                  if (
                    !start ||
                    start.id !== event.pointerId ||
                    !img ||
                    disabled ||
                    reading
                  )
                    return;
                  const width =
                    event.currentTarget.getBoundingClientRect().width;
                  if (!width) return;
                  const next = panPhotoCrop(
                    start.crop,
                    img.naturalWidth / img.naturalHeight,
                    width,
                    event.clientX - start.x,
                    event.clientY - start.y,
                  );
                  drag.current = {
                    id: start.id,
                    x: event.clientX,
                    y: event.clientY,
                    crop: next,
                  };
                  onChange({ ...value, crop: next });
                }}
                onPointerUp={(event) => {
                  if (drag.current?.id !== event.pointerId) return;
                  if (event.currentTarget.hasPointerCapture(event.pointerId))
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  drag.current = null;
                }}
                onPointerCancel={(event) => {
                  if (drag.current?.id === event.pointerId) drag.current = null;
                }}
                onLostPointerCapture={(event) => {
                  if (drag.current?.id === event.pointerId) drag.current = null;
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- Local upload preview; original bytes are retained. */}
                <img
                  ref={photo}
                  src={`data:${value.mime};base64,${value.data}`}
                  alt="上传照片裁剪预览"
                  draggable={false}
                  className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover"
                  style={photoCropStyle(crop)}
                />
              </div>
              <p
                id={cropInstructions}
                className="my-2 text-xs text-[var(--muted-foreground)]"
              >
                拖动照片或聚焦照片后使用方向键移动，滑块调整缩放。仅裁剪展示，查看和下载保留原图。
              </p>
              <label className="mt-2 block text-xs">
                缩放
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.01}
                  value={crop.zoom}
                  disabled={reading}
                  aria-valuetext={`${crop.zoom.toFixed(2)} 倍`}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      crop: { ...crop, zoom: Number(event.target.value) },
                    })
                  }
                  className="mt-1 block w-full"
                />
              </label>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </fieldset>
  );
}
