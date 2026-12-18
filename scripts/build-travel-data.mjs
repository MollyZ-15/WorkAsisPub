// Input: Natural Earth 5.1.1 ADM1, simplified with mapshaper.
//   node scripts/build-travel-data.mjs <adm1-simplified.json> [adm1-raw.json] [adm0.json]
// The raw file is only used as a guard: see below.
import { readFile, mkdir, writeFile } from "node:fs/promises";
const input = JSON.parse(await readFile(process.argv[2], "utf8"));
const raw = process.argv[3]
  ? new Map(
      JSON.parse(await readFile(process.argv[3], "utf8")).features.map((f) => [
        f.properties.adm1_code,
        f.geometry,
      ]),
    )
  : null;
const out = new URL("../public/travel/", import.meta.url);
await mkdir(out, { recursive: true });
const countries = new Map();
const catalog = [];
const names = new Intl.DisplayNames(["zh"], { type: "region" });

const rings = (g) => (g.type === "Polygon" ? g.coordinates : g.coordinates.flat());
const area = (g) => {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rings(g))
    for (const [x, y] of r) {
      if (x < b[0]) b[0] = x;
      if (y < b[1]) b[1] = y;
      if (x > b[2]) b[2] = x;
      if (y > b[3]) b[3] = y;
    }
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
};

/**
 * Simplification guard. A feature whose bounding box shrank past 60% of the raw
 * one renders as a sliver — the "I recorded it but it never turned purple" bug.
 * Keep the raw geometry for those instead; the extra vertices are a few KB and
 * there are only a few dozen of them.
 */
function geometryOf(feature) {
  const original = raw?.get(feature.properties.adm1_code);
  if (!original) return feature.geometry;
  if (area(feature.geometry) >= area(original) * 0.6) return feature.geometry;
  return original;
}

let repaired = 0;
for (const feature of input.features) {
  const p = feature.properties;
  const country = p.adm0_a3;
  if (!/^[A-Z]{3}$/.test(country) || !p.adm1_code) continue;
  const localizedCountry = /^[A-Z]{2}$/.test(p.iso_a2) ? names.of(p.iso_a2) : "";
  const region = {
    id: p.adm1_code,
    name: p.name_zh || p.name,
    english: p.name,
    country,
    countryName: p.admin,
    aliases: [p.name_local, p.name_alt, p.iso_3166_2, localizedCountry].filter(
      Boolean,
    ),
  };
  catalog.push(region);
  const geometry = geometryOf(feature);
  if (raw && geometry !== feature.geometry) repaired++;
  const features = countries.get(country) ?? [];
  features.push({
    type: "Feature",
    properties: { id: region.id, name: region.name },
    geometry,
  });
  countries.set(country, features);
}
for (const [country, features] of countries)
  await writeFile(
    new URL(`${country}.json`, out),
    JSON.stringify({ type: "FeatureCollection", features }),
  );
await writeFile(new URL("catalog.json", out), JSON.stringify(catalog));
console.log(
  `${catalog.length} ADM1 regions, ${countries.size} countries/territories` +
    (raw ? `, ${repaired} kept raw geometry (bbox guard)` : ""),
);
if (process.argv[4]) {
  const world = JSON.parse(await readFile(process.argv[4], "utf8"));
  await writeFile(
    new URL("world.json", out),
    JSON.stringify({
      type: "FeatureCollection",
      features: world.features.map((f) => ({
        type: "Feature",
        properties: {},
        geometry: f.geometry,
      })),
    }),
  );
}
