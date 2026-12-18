"use client";

import { useState } from "react";
import clsx from "clsx";
import type { Book } from "@/lib/hooks/useLibrary";

/** 封面:有 cover URL 用图,否则标题首字占位(海报墙/作品页共用)。 */
export default function BookCover({
  book,
  className,
}: {
  book: Pick<Book, "title" | "cover">;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const showImg = book.cover !== undefined && !broken;
  return (
    <div
      className={clsx(
        "flex items-center justify-center overflow-hidden rounded-[10px] bg-[var(--muted)]",
        className
      )}
    >
      {showImg ? (
        // 外链封面(用户 vault 数据),不走 next/image 优化
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={book.cover}
          alt={`《${book.title}》封面`}
          className="h-full w-full object-cover"
          onError={() => setBroken(true)}
        />
      ) : (
        <span className="text-2xl font-extrabold text-[var(--muted-foreground)]">
          {book.title.slice(0, 1)}
        </span>
      )}
    </div>
  );
}
