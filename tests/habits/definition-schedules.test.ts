import { expect, it } from "vitest";
import { parseDefBody } from "@/app/api/habits/definitions/shared";

const parse = (body: unknown) => parseDefBody(new Request("http://localhost/api/habits/definitions", {
  method: "POST", body: JSON.stringify(body),
}));

it("parses monthdays and their optimistic concurrency snapshot", async () => {
  expect(await parse({ monthdays: [31, 2, 2], expected: { monthdays: [1] } })).toEqual({ monthdays: [2, 31], expected: { monthdays: [1] } });
});

it.each([
  { monthdays: [0] }, { monthdays: [32] }, { monthdays: [1.5] }, { monthdays: "1" },
  { freq: "daily", monthdays: [1] }, { freq: 3, weekdays: [0] }, { weekdays: [0], monthdays: [1] },
])("rejects invalid or conflicting schedules %j", async body => {
  const result = await parse(body);
  expect(result).toBeInstanceOf(Response);
  expect((result as Response).status).toBe(400);
});
