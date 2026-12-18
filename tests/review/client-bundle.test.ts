import { build } from "esbuild";
import { expect, it } from "vitest";

it.each([
  "components/review/ReviewEditor.tsx",
  "components/taskbook/WeekBoard.tsx",
  "components/taskbook/MonthBoard.tsx",
  "components/dashboard/TodayPlansCard.tsx",
])("bundles %s for the browser without server dependencies", async (entryPoint) => {
  const result = await build({
    entryPoints: [entryPoint],
    bundle: true,
    platform: "browser",
    format: "esm",
    write: false,
    metafile: true,
    logLevel: "silent",
  });

  expect(Object.keys(result.metafile!.inputs)).not.toEqual(
    expect.arrayContaining([
      // The shared daily schema is pure; vault I/O must remain server-only.
      expect.stringMatching(/lib\/(?:vault\/(?!daily-schema\.ts$)|plans\/plans\.ts$)/),
    ]),
  );
});
