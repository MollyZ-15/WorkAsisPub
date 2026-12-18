import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import { expect, it, vi } from "vitest";
import QuantityEntry from "@/components/habits/QuantityEntry";
import HabitStrip from "@/components/taskbook/HabitStrip";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));

it("QuantityEntry resolves its visible and accessible label by quantity ID", () => {
  const html = renderToStaticMarkup(React.createElement(SWRConfig, {
    value: { fallback: { "/api/quantities/definitions": { quantities: [
      { id: "q_words001", name: "Vocabulary", unit: "words" },
    ] } } },
  }, React.createElement(QuantityEntry, { name: "q_words001", total: 12 })));
  expect(html).toContain("Vocabulary");
  expect(html).not.toContain("q_words001");
});

it("QuantityEntry never exposes an unresolved ID", () => {
  const html = renderToStaticMarkup(React.createElement(QuantityEntry, { name: "q_missing1" }));
  expect(html).not.toContain("q_missing1");
  expect(html).toContain("aria-label=");
});

it.each(["words", undefined])("HabitStrip displays resolved quantity metadata with unit %s", unit => {
  const html = renderToStaticMarkup(React.createElement(HabitStrip, {
    date: "2026-01-10", detailHref: id => `/habits/${id}`,
    habits: [{ id: "h_read0001", name: "Read", icon: "book", freq: "daily",
      doneToday: false, streak: 0, monthRate: 0, week: [], promptForNote: false,
      quantity: "q_words001", quantityName: "Vocabulary", quantityUnit: unit, quantityTotal: 12 }],
  }));
  expect(html).toContain(unit ?? "Vocabulary");
  expect(html).not.toContain("q_words001");
  expect(html).toContain('href="/habits/h_read0001"');
});
