"use client";
import useSWR from "swr";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Visit } from "@/lib/travel/types";
import {
  boxString,
  frame,
  prepare,
  ringsOf,
  viewBox,
  type Feature,
  type Ring,
} from "@/lib/travel/frame";
type Collection = { features: Feature[] };
async function load(url: string): Promise<Collection> {
  const r = await fetch(url);
  if (!r.ok) throw new Error("地图边界加载失败");
  return r.json();
}
// 国家视图用墨卡托投影(更接近常见地图观感);世界视图保留等距圆柱,南极洲不变形丢入视野
const merc = (lat: number) =>
  (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;
function line(rings: Ring[], py: (lat: number) => number) {
  return rings
    .map(
      (r) =>
        r
          .map(
            ([x, y], i) => `${i ? "L" : "M"}${x.toFixed(3)},${(-py(y)).toFixed(3)}`,
          )
          .join(" ") + "Z",
    )
    .join(" ");
}
export default function TravelMap({
  visits,
  country = "",
  onRegion,
  compact = false,
  interactive = false,
}: {
  visits: Visit[];
  country?: string;
  onRegion?: (id: string) => void;
  compact?: boolean;
  interactive?: boolean;
}) {
  const [camera, setCamera] = useState({ country, zoom: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const view =
    camera.country === country ? camera : { country, zoom: 1, x: 0, y: 0 };
  const countries = country
    ? [country]
    : [...new Set(visits.map((v) => v.country))].sort();
  const { data: world } = useSWR("/travel/world.json", load);
  const { data, error } = useSWR(
    `travel-shapes:${countries.join(",")}`,
    async () =>
      (
        await Promise.all(countries.map((c) => load(`/travel/${c}.json`)))
      ).flatMap((c) => c.features),
  );
  const visited = new Set(visits.map((v) => v.regionId));
  const py = country ? merc : (lat: number) => lat;
  const framed = useMemo(
    () => (country && data?.length ? prepare(data, merc) : null),
    [country, data],
  );
  const shapes = framed
    ? framed.map((i) => ({ key: i.id, name: i.name, lines: i.rings }))
    : (data ?? []).map((f) => ({
        key: f.properties.id ?? "",
        name: f.properties.name,
        lines: ringsOf(f.geometry),
      }));
  let box = boxString({ x0: -180, y0: -85, x1: 180, y1: 85 });
  if (framed) box = boxString(viewBox(frame(framed, visited)));
  const [bx, by, bw, bh] = box.split(" ").map(Number);
  // 滚轮缩放需要 preventDefault 阻止页面滚动,React 的合成 wheel 是 passive 的,用原生监听
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = container.current;
    if (!el || !interactive) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const fx = (e.clientX - rect.left) / rect.width,
        fy = (e.clientY - rect.top) / rect.height;
      setCamera((prev) => {
        const v =
          prev.country === country ? prev : { country, zoom: 1, x: 0, y: 0 };
        const vw = bw / v.zoom,
          vh = bh / v.zoom;
        const wx = bx + bw / 2 - vw / 2 + v.x + fx * vw,
          wy = by + bh / 2 - vh / 2 + v.y + fy * vh;
        const zoom = Math.min(
          16,
          Math.max(1, v.zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2)),
        );
        return {
          country,
          zoom,
          x: wx - fx * (bw / zoom) - (bx + bw / 2 - bw / zoom / 2),
          y: wy - fy * (bh / zoom) - (by + bh / 2 - bh / zoom / 2),
        };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [interactive, country, bx, by, bw, bh]);
  box = `${bx + bw / 2 - bw / view.zoom / 2 + view.x} ${by + bh / 2 - bh / view.zoom / 2 + view.y} ${bw / view.zoom} ${bh / view.zoom}`;
  return (
    <div
      ref={container}
      className={`relative w-full overflow-hidden ${
        compact
          ? "aspect-[3/2] rounded-xl bg-[#f6f3fb]"
          : "h-full bg-[#f5f5fa]"
      }`}
    >
      <svg
        viewBox={box}
        preserveAspectRatio="xMidYMid meet"
        className={`h-full w-full ${interactive ? "touch-none" : ""}`}
        role="img"
        aria-label="省州旅行足迹地图，紫色为已到访区域"
        onPointerDown={(e) => {
          if (!interactive) return;
          drag.current = { x: e.clientX, y: e.clientY };
          moved.current = false;
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const dx = e.clientX - drag.current.x,
            dy = e.clientY - drag.current.y;
          if (!moved.current) {
            if (Math.abs(dx) + Math.abs(dy) <= 4) return;
            moved.current = true;
            // 越过拖拽阈值才捕获指针,否则 click 会被重定向到 svg,地区点不到
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          const rect = e.currentTarget.getBoundingClientRect();
          const scale = Math.max(bw / rect.width, bh / rect.height) / view.zoom;
          setCamera({
            ...view,
            x: view.x - dx * scale,
            y: view.y - dy * scale,
          });
          drag.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        {!country &&
          world?.features.map((f, i) => (
            <path
              key={i}
              d={line(ringsOf(f.geometry), py)}
              fill="#fff"
              stroke="#ded6eb"
              strokeWidth={0.25}
            />
          ))}
        {shapes.map(({ key, name, lines }) => (
          <path
            key={key}
            d={line(lines, py)}
            fill={visited.has(key) ? "#8C7CF0" : "#fff"}
            stroke="#c9bddc"
            strokeWidth={country ? 0.12 : 0.2}
            fillRule="evenodd"
            className={onRegion ? "cursor-pointer hover:fill-[#bca4e7]" : ""}
            onClick={() => {
              if (moved.current) return;
              onRegion?.(key);
            }}
          >
            <title>{name}</title>
          </path>
        ))}
      </svg>
      {interactive && (
        <div className="absolute right-2 bottom-2 flex gap-1 text-xs">
          <button
            className="rounded-[9px] border border-[var(--border)] bg-white px-2.5 py-1.5"
            onClick={() => setCamera({ country, zoom: 1, x: 0, y: 0 })}
          >
            重置
          </button>
          <button
            aria-label="放大地图"
            className="rounded-[9px] border border-[var(--border)] bg-white px-2.5 py-1.5"
            onClick={() =>
              setCamera({ ...view, zoom: Math.min(16, view.zoom * 1.5) })
            }
          >
            +
          </button>
          <button
            aria-label="缩小地图"
            className="rounded-[9px] border border-[var(--border)] bg-white px-2.5 py-1.5"
            onClick={() =>
              setCamera({ ...view, zoom: Math.max(1, view.zoom / 1.5) })
            }
          >
            −
          </button>
        </div>
      )}
      {error && (
        <p role="status" className="absolute bottom-2 left-2 text-xs">
          边界暂不可用，记录仍保留
        </p>
      )}
    </div>
  );
}
