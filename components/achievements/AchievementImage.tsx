"use client";

import {
  imageUrl,
  photoCropStyle,
  type AchievementImage as ImageData,
} from "@/lib/achievements/image";

export default function AchievementImage({
  image,
  date,
}: {
  image: ImageData;
  date: string;
}) {
  if (image.mode === "photo")
    return (
      <div className="mx-auto relative aspect-[3/2] w-full max-w-[360px] overflow-hidden rounded-[12px] bg-[#FAF8F2]">
        {/* eslint-disable-next-line @next/next/no-img-element -- Display-only crop of the private original. */}
        <img
          src={imageUrl(image, date)}
          alt="成就照片"
          className="absolute inset-0 h-full w-full object-cover"
          style={photoCropStyle(image.crop)}
        />
      </div>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- Local SVG preview.
    <img
      src={imageUrl(image, date)}
      alt={`${image.title} ${date} ${image.text}`}
      className="mx-auto aspect-[3/2] w-full max-w-[360px] rounded-[12px] object-contain"
    />
  );
}
