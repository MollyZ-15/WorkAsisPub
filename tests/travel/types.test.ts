import { expect, it } from "vitest";
import { placeLabel } from "@/lib/travel/types";
import type { Region } from "@/lib/travel/types";

const region = (over: Partial<Region>): Region => ({
  id: "X-1",
  name: "某地区",
  english: "Somewhere",
  country: "XXX",
  countryName: "Someland",
  aliases: [],
  ...over,
});

it("placeLabel:国内给「中国-省份」,国外给中文国名,缺别名退回英文国名", () => {
  expect(
    placeLabel(
      region({
        country: "CHN",
        name: "新疆维吾尔自治区",
        aliases: ["CN-XJ", "中国"],
      }),
    ),
  ).toBe("中国-新疆维吾尔自治区");
  expect(
    placeLabel(
      region({ country: "NOR", name: "诺尔兰郡", aliases: ["NO-18", "挪威"] }),
    ),
  ).toBe("挪威");
  expect(
    placeLabel(region({ countryName: "Norway", aliases: ["NO-18"] })),
  ).toBe("Norway");
});
