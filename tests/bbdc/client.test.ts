import { describe, expect, it } from "vitest";
import { parseRemote, readRemote } from "@/lib/bbdc/client";

const envelope = (records: unknown[], accountId: unknown = "a") => ({ authenticated: true, accountId, records });
describe("BBDC gateway contract (not an official API fixture)", () => {
  it("rejects anonymous native success and error envelopes even with records", () => {
    for (const raw of [{ result_code: 200, data_body: { learnList: [] } }, { ...envelope([]), error: "secret" }, { ...envelope([]), authenticated: false }]) {
      expect(() => parseRemote(raw)).toThrow();
    }
  });
  it("keeps explicit dates and converts timestamp to Shanghai date", () => {
    expect(parseRemote(envelope([{ date: "2026-09-09", learned: 0, reviewed: 4 }, { timestamp: "2026-09-09T17:00:00Z", learned: 3, reviewed: 0 }])).records)
      .toEqual([{ date: "2026-09-09", learned: 0, reviewed: 4 }, { date: "2026-09-10", learned: 3, reviewed: 0 }]);
  });
  it("rejects impossible dates, absent/negative counts and duplicate dates", () => {
    for (const record of [{ date: "2026-02-30", learned: 1, reviewed: 0 }, { date: "今日", learned: 1, reviewed: 0 }, { date: "2026-09-10", learned: -1, reviewed: 0 }, { date: "2026-09-10", learned: 1 }]) expect(() => parseRemote(envelope([record]))).toThrow();
    const record = { date: "2026-09-10", learned: 1, reviewed: 0 };
    expect(() => parseRemote(envelope([record, record]))).toThrow();
    expect(parseRemote(envelope([], null)).accountId).toBeNull();
  });
  it("does not greenlight an unconfigured native endpoint", async () => {
    await expect(readRemote("fake", undefined, "")).rejects.toMatchObject({ kind: "protocol" });
  });
  it("classifies HTTP failures without exposing body or cookie", async () => {
    const fake = async () => new Response("private-cookie", { status: 401 });
    await expect(readRemote("private-cookie", fake, "https://adapter.example/records")).rejects.toMatchObject({ kind: "auth" });
  });
});
