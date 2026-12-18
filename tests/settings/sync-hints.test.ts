import { expect, it } from "vitest";
import {
  habitSyncSuggestion,
  quantitySyncHint,
} from "@/lib/settings/sync-hints";

const words = { id: "q_words001", name: "单词" };
const connected = { configured: true, binding: null };
const bound = {
  configured: true,
  binding: { habit: "h_beici001", quantity: "q_words001" },
};
const off = { configured: false };

it("suggests binding by id, using the display name only as a hint", () => {
  // 未绑定过:给出入口,但没有可复用的数量 id
  expect(habitSyncSuggestion(connected, { id: "h_beici002", name: "背单词" })).toEqual({
    habit: "h_beici002",
    quantity: null,
  });
  // 已绑定其他习惯:同名不同 id 是新目标,可一键复用已有数量 id
  expect(habitSyncSuggestion(bound, { id: "h_meiri001", name: "每日单词" })).toEqual({
    habit: "h_meiri001",
    quantity: "q_words001",
  });
  // 名字不含「单词」不猜;未连接不建议;已绑定同一 id 不重复建议
  expect(habitSyncSuggestion(connected, { id: "h_yundong1", name: "运动" })).toBeNull();
  expect(habitSyncSuggestion(off, { id: "h_beici002", name: "背单词" })).toBeNull();
  expect(habitSyncSuggestion(bound, { id: "h_beici001", name: "背单词" })).toBeNull();
});

it("badges synced quantities by id and guides unconnected or unbound ones", () => {
  expect(quantitySyncHint(bound, words)).toBe("synced");
  // 同名不同 id 不算已同步
  expect(quantitySyncHint(bound, { id: "q_other001", name: "单词" })).toBe("unbound");
  expect(quantitySyncHint(connected, words)).toBe("unbound");
  expect(quantitySyncHint(off, words)).toBe("connect");
  expect(quantitySyncHint(bound, { id: "q_read0001", name: "阅读时长" })).toBeNull();
  expect(quantitySyncHint(bound, { id: "q_empty001", name: "" })).toBeNull();
});
