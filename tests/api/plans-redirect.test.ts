import { describe, expect, it } from "vitest";
import { plansRedirectTarget } from "@/lib/taskbook/plans-redirect";

describe("plansRedirectTarget", () => {
  it("no params redirects to the plain taskbook", () => {
    expect(plansRedirectTarget(new URLSearchParams())).toBe("/taskbook");
  });

  it("passes a valid date and tier through", () => {
    expect(
      plansRedirectTarget(new URLSearchParams("date=2026-09-05&tier=day")),
    ).toBe("/taskbook?date=2026-09-05&tier=day");
    expect(
      plansRedirectTarget(new URLSearchParams("date=2026-09-05&tier=week")),
    ).toBe("/taskbook?date=2026-09-05&tier=week");
    expect(
      plansRedirectTarget(new URLSearchParams("tier=month")),
    ).toBe("/taskbook?tier=month");
  });

  it.each(["2026-9-5", "2026-02-30", "not-a-date", "2026-13-01"])(
    "silently drops the invalid date %s",
    (date) => {
      expect(
        plansRedirectTarget(new URLSearchParams(`date=${date}&tier=day`)),
      ).toBe("/taskbook?tier=day");
    },
  );

  it("silently drops an invalid tier and unknown params", () => {
    expect(
      plansRedirectTarget(new URLSearchParams("tier=year&date=2026-09-05&foo=1")),
    ).toBe("/taskbook?date=2026-09-05");
  });
});
