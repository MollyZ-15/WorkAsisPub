// Step 1 of the travel data rebuild: give every feature its own simplification rate.
//   node scripts/prepare-travel-simplify.mjs <adm1-raw.json> <out.json> [min-points]
//
// A single global percentage cannot serve both Sakha (12,000 vertices) and Phuket
// (80): whatever leaves the big ones smooth flattens the small ones into slivers
// that are invisible on the map. Rates here keep at least `min-points` vertices per
// feature, so small provinces stay recognisable and large ones get simplified hard.
import { readFileSync, writeFileSync } from "node:fs";

const MIN_POINTS = Number(process.argv[4] ?? 48);
const input = JSON.parse(readFileSync(process.argv[2], "utf8"));
const rings = (g) => (g.type === "Polygon" ? g.coordinates : g.coordinates.flat());

let total = 0;
let kept = 0;
for (const feature of input.features) {
  const points = rings(feature.geometry).reduce((n, r) => n + r.length, 0);
  // mapshaper takes a percentage of removable points, and reads it as a fraction.
  feature.properties.simp = Math.max(0.01, Math.min(1, MIN_POINTS / points));
  total += points;
  kept += Math.min(points, Math.max(MIN_POINTS, Math.round(points * feature.properties.simp)));
}
writeFileSync(process.argv[3], JSON.stringify(input));
console.log(
  `${input.features.length} features, ${total} vertices -> about ${kept} kept ` +
    `(${(kept / total).toFixed(2)}x, floor ${MIN_POINTS} vertices/feature)`,
);
