import { createDecipheriv } from "node:crypto";
import { expect, it } from "vitest";
import { buildSid, parseNative, parseUserId, readNative } from "@/lib/bbdc/native";

export const fixture = () => ({ result_code: 200, data_kind: "dv", data_version: "dk", data_body: {
  currentTimeMillis: Date.parse("2026-01-01T17:00:00Z"),
  learnList: [{ date: "12-31", learnNum: 2, reviewNum: 7 }, { date: "01-01", learnNum: 0, reviewNum: 6 }, { date: "今日", learnNum: 3, reviewNum: 0 }],
  durationList: [], total_duration_num: 0,
} });
it("validates IDs and extracts only an exact official share URL without fetching it", () => {
  expect(parseUserId("12345678")).toBe("12345678");
  expect(parseUserId("https://learnywhere.cn/bb/share?userId=12345678")).toBe("12345678");
  for (const value of ["", "0", "01", " 123", "1e8", "-2", "12&x=3", "9007199254740992", "https://evil.example/?userId=123", "https://learnywhere.cn.evil.example/?userId=123", "https://learnywhere.cn/?userId=1&userId=2"]) expect(() => parseUserId(value)).toThrow();
});
it("produces deterministic grouped SID with the expected decrypted protocol fields", () => {
  const sid = buildSid("12345678");
  expect(buildSid("12345678")).toBe(sid);
  expect(sid.split(" ").slice(0, -1).every(chunk => chunk.length === 60)).toBe(true);
  const decipher = createDecipheriv("des-ede3-cbc", Buffer.from("iscooleriscooleriscooler"), Buffer.from([1, 113, 97, 122, 2, 119, 115, 120]));
  const plain = Buffer.concat([decipher.update(Buffer.from(sid.replaceAll(" ", ""), "base64")), decipher.final()]).toString();
  expect(plain).toBe("umid=2d6bed51365d48070db91741b651ae&installQT=0&user_id=12345678&timezone=480&channel=isCool&udid=aaKANB7MGlkDAGUYdwRRiaYB&app_id=600000001&device=Xiaomi|MI 9|MI 9|9&version=5.9.20&installLE=0");
});
it("uses only official SID query without credentials and resolves year rollover by upstream Shanghai time", async () => {
  const urls: URL[] = [];
  const result = await readNative("12345678", async (input, init) => {
    const url = new URL(String(input)); urls.push(url);
    expect(url.origin + url.pathname).toBe("https://learnywhere.cn/api/bb/dashboard/profile/search");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("cookie")).toBeNull();
    expect(new Headers(init?.headers).get("authorization")).toBeNull();
    return Response.json(url.search ? fixture() : { ...fixture(), data_body: { ...fixture().data_body, learnList: [] } });
  });
  expect(urls[0].searchParams.get("sid")).toBe(buildSid("12345678"));
  expect(urls[0].search).toContain("%20");
  expect([...urls[0].searchParams.keys()]).toEqual(["sid"]);
  expect(result.records).toEqual([{ date: "2025-12-31", learned: 2, reviewed: 7 }, { date: "2026-01-01", learned: 0, reviewed: 6 }, { date: "2026-01-02", learned: 3, reviewed: 0 }]);
});
it("rejects anonymous-equivalent data, malformed counts and upstream errors without leaking SID", async () => {
  await expect(readNative("12345678", async () => Response.json(fixture()))).rejects.toMatchObject({ kind: "response" });
  for (const raw of [{ result_code: 500 }, { ...fixture(), data_body: { ...fixture().data_body, learnList: [{ date: "今日", learnNum: -1, reviewNum: 0 }] } }]) {
    await expect(readNative("12345678", async () => Response.json(raw))).rejects.toMatchObject({ kind: "response" });
  }
  await expect(readNative("12345678", async () => { throw new Error(buildSid("12345678")); })).rejects.toThrow("网络请求失败");
});
it("prefers full upstream dates, falls back to Shanghai time, and rejects duplicates or impossible dates", () => {
  const envelope = (learnList: unknown[]) => ({ result_code: 200, data_body: { learnList } });
  expect(parseNative(envelope([{ date: "2025-12-30", learnNum: 1, reviewNum: 0 }, { date: "今日", learnNum: 0, reviewNum: 1 }]), new Date("2026-01-01T17:00:00Z")).records.map(r => r.date)).toEqual(["2025-12-30", "2026-01-02"]);
  for (const date of ["02-30", "2026-02-30", "garbage"]) expect(() => parseNative(envelope([{ date, learnNum: 0, reviewNum: 1 }]))).toThrow();
  expect(() => parseNative(envelope([{ date: "今日", learnNum: 0, reviewNum: 1 }, { date: "今日", learnNum: 0, reviewNum: 1 }]))).toThrow();
});
