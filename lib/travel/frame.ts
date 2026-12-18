/** 国家视图的取景计算。纯函数,单独放一个模块是为了能直接拿真实边界数据做回归测试。 */
export type Ring = number[][];
export type Box = { x0: number; x1: number; y0: number; y1: number };
export type Geometry =
  | { type: "Polygon"; coordinates: number[][][] }
  | { type: "MultiPolygon"; coordinates: number[][][][] };
export type Feature = {
  properties: { id?: string; name?: string };
  geometry: Geometry;
};
export type Item = { id: string; name?: string; rings: Ring[] } & Box;

export function ringsOf(geometry: Geometry): Ring[] {
  return geometry.type === "Polygon" ? geometry.coordinates : geometry.coordinates.flat();
}

/**
 * 环级经度解缠:跨换日线的多边形(如楚科奇自治区)按要素整体平移修不好,
 * 必须逐个环先按前一点对齐,再平移到参考经度附近。
 */
export function unwrapRing(ring: Ring, ref: number): Ring {
  let prev: number | null = null;
  const points = ring.map(([x, y]) => {
    // 取与上一点最近的那一份经度:-179 在 179 之后应该读作 181,而不是往回绕 360°
    const lon = prev === null ? x : x + Math.round((prev - x) / 360) * 360;
    prev = lon;
    return [lon, y];
  });
  const lons = points.map((p) => p[0]).sort((a, b) => a - b);
  const shift = Math.round((ref - lons[lons.length >> 1]) / 360) * 360;
  return points.map(([x, y]) => [x + shift, y]);
}

export const merge = (a: Box, b: Box): Box => ({
  x0: Math.min(a.x0, b.x0),
  x1: Math.max(a.x1, b.x1),
  y0: Math.min(a.y0, b.y0),
  y1: Math.max(a.y1, b.y1),
});
const spanX = (b: Box) => b.x1 - b.x0;
const spanY = (b: Box) => b.y1 - b.y0;

/** 包围盒外扩比它大这么多倍就算同一片主图;太大会把冲绳并进日本、把查塔姆群岛并进新西兰 */
const GAP = 2;

/** 逐要素解缠并算出投影后的包围盒。画路径与算取景必须用同一套坐标,所以两者共用它的输出。 */
export function prepare(features: Feature[], py: (lat: number) => number): Item[] {
  const lons: number[] = [];
  for (const f of features) for (const r of ringsOf(f.geometry)) for (const p of r) lons.push(p[0]);
  lons.sort((a, b) => a - b);
  const ref = lons[lons.length >> 1];
  return features.map((f) => {
    const rings = ringsOf(f.geometry).map((r) => unwrapRing(r, ref));
    const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    for (const r of rings)
      for (const [x, y] of r) {
        const py0 = -py(y);
        if (x < box.x0) box.x0 = x;
        if (x > box.x1) box.x1 = x;
        if (py0 < box.y0) box.y0 = py0;
        if (py0 > box.y1) box.y1 = py0;
      }
    return { id: f.properties.id ?? "", name: f.properties.name, rings, ...box };
  });
}

/**
 * 国家视图取景。只取「含已到访要素的簇」里最大的那个,没有到访要素时取最大簇——
 * 否则法属圭亚那、加勒比荷兰、阿拉斯加+夏威夷会把本土挤成小点。
 * 主簇之外的已到访要素要并进来:紫色区域看不见就等于没记录(原始 spec 的硬约束)。
 */
export function frame(items: Item[], visited: Set<string> = new Set()): Box {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i],
        b = items[j];
      if (a.x0 - GAP <= b.x1 && b.x0 - GAP <= a.x1 && a.y0 - GAP <= b.y1 && b.y0 - GAP <= a.y1)
        parent[find(i)] = find(j);
    }
  const groups = new Map<number, Item[]>();
  items.forEach((item, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(item);
    else groups.set(root, [item]);
  });
  const scored = [...groups.values()].map((group) => ({
    box: group.reduce<Box>(merge, group[0]),
    // 要素数优先,并列时比面积之和:比包围盒面积更不容易让分散的簇胜出
    count: group.length,
    area: group.reduce((sum, item) => sum + spanX(item) * spanY(item), 0),
  }));
  const main = scored.sort((a, b) => b.count - a.count || b.area - a.area)[0].box;
  return items.filter((i) => visited.has(i.id)).reduce<Box>(merge, main);
}

/**
 * 四周留白与最小跨度。留白必须按比例:特内里费这类要素跨度只有 0.5°,
 * 固定留白 2° 会把 88% 的画面吃掉。最小跨度兜住梵蒂冈、摩纳哥这类退化盒。
 */
export function viewBox(box: Box, minSpan = 0.5, ratio = 0.03): Box {
  const x = Math.max(minSpan, spanX(box)) * ratio;
  const y = Math.max(minSpan, spanY(box)) * ratio;
  const midX = (box.x0 + box.x1) / 2;
  const midY = (box.y0 + box.y1) / 2;
  const halfX = Math.max(minSpan, spanX(box)) / 2 + x;
  const halfY = Math.max(minSpan, spanY(box)) / 2 + y;
  return {
    x0: midX - halfX,
    x1: midX + halfX,
    y0: midY - halfY,
    y1: midY + halfY,
  };
}

export const boxString = (b: Box) => `${b.x0} ${b.y0} ${spanX(b)} ${spanY(b)}`;
