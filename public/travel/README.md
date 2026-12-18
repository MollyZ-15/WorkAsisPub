# Travel Boundary Data

Source: Natural Earth 1:10m Admin 1 states/provinces, version 5.1.1 (2022-05-09).
https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_1_states_provinces.zip
License: public domain. https://www.naturalearthdata.com/about/terms-of-use/

Catalog: 4,596 ADM1 features across 251 country/territory codes in this dataset.
Country/territory codes and administrative divisions reflect the source, not a political endorsement.
This is a generalized 2022 cartographic dataset, not a current authoritative cadastral map.
Small islands, newer divisions, translations and disputed boundaries may be incomplete.
Search supports catalog province/state names and aliases, not arbitrary cities.
No DataV prototype boundary data is included.

## Rebuilding

`adm1_code` is the `regionId` stored in the vault, so the source version must not change:
a different Natural Earth release renames and renumbers divisions, and existing visits
would stop resolving. Check the id set before replacing anything (see below).

```sh
npm install --prefix /tmp/ms mapshaper        # not a project dependency
curl -O https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_1_states_provinces.zip
curl -O https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_0_countries.zip
MS=/tmp/ms/node_modules/.bin/mapshaper

$MS -i ne_10m_admin_1_states_provinces.shp -o adm1-raw.json format=geojson precision=0.0001
node scripts/prepare-travel-simplify.mjs adm1-raw.json adm1-pre.json 48
$MS -i adm1-pre.json -simplify variable percentage=simp keep-shapes \
    -o adm1-simp.json format=geojson precision=0.0001

$MS -i ne_10m_admin_0_countries.shp -simplify 2% keep-shapes \
    -o adm0-world.json format=geojson precision=0.0001    # world backdrop only

node scripts/build-travel-data.mjs adm1-simp.json adm1-raw.json adm0-world.json
```

Two things keep small provinces visible, and both exist because of one bug: with a flat
`-simplify 1%`, 伊斯坦堡省 collapsed from 1.735°×0.665° to 0.047°×0.459° — four vertices
rendering as 0.86px, so a recorded region never appeared to turn purple.

- `prepare-travel-simplify.mjs` gives every feature its own rate, keeping at least 48
  vertices each. A single percentage cannot serve both Sakha and Phuket.
- `build-travel-data.mjs` compares each simplified bounding box against the raw one and
  falls back to the raw geometry when it shrank below 60%. That guard is what makes the
  result robust to future tweaks of the simplification parameters: it uses bbox size, the
  quantity that decides whether a region is visible at all, rather than a vertex count.

After a rebuild, compare the new `catalog.json` ids against the old ones; the diff must be
empty, or visits already in the vault will stop resolving:

```sh
node --input-type=module -e '
import { readFileSync } from "node:fs";
const ids = (p) => JSON.parse(readFileSync(p, "utf8")).map((r) => r.id).sort();
const [a, b] = [ids("./public/travel/catalog.json"), ids("/tmp/old-catalog.json")];
console.log(b.filter((id) => !a.includes(id)).length, "ids lost");'
```

`tests/travel/frame.test.ts` reads these files and fails if the data regresses: it asserts
that a handful of well-known regions keep a usable bounding box and that almost no feature
is left with four or fewer vertices.
