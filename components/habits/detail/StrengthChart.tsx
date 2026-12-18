"use client";

import type { StrengthPoint } from "@/lib/stats/habits";

const W = 600;
const H = 110;
const PAD = 6;

/**
 * 习惯强度分曲线(Loop 指数平滑,0-100%):漏做缓降不归零。
 * 纯 SVG 折线 + 末端圆点,无坐标轴。
 */
export default function StrengthChart({
  points,
}: {
  points: StrengthPoint[];
}) {
  if (points.length === 0) {
    return (
      <p className="text-sm text-[var(--muted-foreground)]">
        还没有打卡记录,完成一次后这里会出现强度曲线。
      </p>
    );
  }

  const current = points[points.length - 1].score;
  const stepX = points.length > 1 ? (W - PAD * 2) / (points.length - 1) : 0;
  const toXY = (p: StrengthPoint, i: number): string => {
    const x = points.length > 1 ? PAD + i * stepX : W / 2;
    const y = PAD + (1 - p.score) * (H - PAD * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };
  const line = points.map(toXY).join(" ");
  const [lastX, lastY] = toXY(points[points.length - 1], points.length - 1)
    .split(",")
    .map(Number);

  return (
    <div>
      <div className="mb-2 flex items-baseline gap-2">
        <span className="text-[18px] font-extrabold text-[var(--primary-strong)]">
          {Math.round(current * 100)}%
        </span>
        <span className="text-[11px] text-[var(--muted-foreground)]">
          当前强度 · 漏做会缓降,不归零
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-[110px] w-full"
        role="img"
        aria-label={`习惯强度分曲线,当前 ${Math.round(current * 100)}%`}
        preserveAspectRatio="none"
      >
        <polyline
          points={line}
          fill="none"
          stroke="var(--primary)"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        <circle cx={lastX} cy={lastY} r="4" fill="var(--primary-strong)" />
      </svg>
    </div>
  );
}
