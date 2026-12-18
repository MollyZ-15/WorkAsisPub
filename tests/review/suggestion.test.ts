import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getGateway, MockAgentGateway } from "@/lib/agent/gateway";
import { confirmReview } from "@/lib/review/generate";
import { formatReviewSuggestion } from "@/lib/review/suggestion";
import { VaultStore } from "@/lib/vault/store";

// The conditional setter is implemented separately; test its caller contract here.
const persistence = vi.hoisted(() => ({
  markConfirmed: vi.fn(),
  discardRevision: vi.fn(() => 7),
  setReviewSuggestion: vi.fn(() => true),
}));
vi.mock("@/lib/review/store", () => ({
  ...persistence,
  getDraft: vi.fn(),
  saveDraft: vi.fn(),
}));

const content = "# Weekly review\n\nShipped the report. Need to prepare the next release.";
const raw = JSON.stringify({ achievements: ["Shipped the report"], plans: ["Prepare release checklist"] });
const formatted = "### \u6210\u5c31\u5361\u5efa\u8bae\n- Shipped the report\n\n### \u4e0b\u671f\u8ba1\u5212\u5efa\u8bae\n- Prepare release checklist";

describe("formatReviewSuggestion", () => {
  it("formats structured output and JSON fences identically", () => {
    expect(formatReviewSuggestion(raw, content)).toBe(formatted);
    expect(formatReviewSuggestion(`\n\`\`\`json\n${raw}\n\`\`\`\n`, content)).toBe(formatted);
    expect(formatReviewSuggestion(`\`\`\`\n${raw}\n\`\`\``, content)).toBe(formatted);
  });

  it.each([
    null, "", "Useful suggestion", "{", "null", "[]",
    JSON.stringify({ achievements: [] }),
    JSON.stringify({ achievements: [], plans: "plan" }),
    JSON.stringify({ achievements: [1], plans: [] }),
    JSON.stringify({ achievements: [" "], plans: [] }),
    JSON.stringify({ achievements: [], plans: [], review: content }),
    JSON.stringify({ achievements: [], plans: [] }),
    JSON.stringify({ achievements: ["a", "b", "c", "d"], plans: [] }),
    JSON.stringify({ achievements: [], plans: ["a", "b", "c", "d"] }),
    JSON.stringify({ achievements: ["a".repeat(301)], plans: [] }),
    JSON.stringify({ achievements: [], plans: ["a".repeat(301)] }),
    JSON.stringify({ achievements: [`Summary: ${content}`], plans: [] }),
    JSON.stringify({ achievements: [], plans: [content.replace(/\s+/g, " ")] }),
    JSON.stringify({ achievements: ["mock \u56de\u590d: received"], plans: [] }),
    `mock reply: ${raw}`,
    `Here is the JSON: ${raw}`,
  ])("rejects invalid, unstructured, empty, excessive or echoed output: %s", (input) => {
    expect(formatReviewSuggestion(input, content)).toBeNull();
  });

  it("accepts the limits, omits empty sections and flattens whitespace", () => {
    const entries = ["a".repeat(300), "Second\nline", "Third"];
    expect(formatReviewSuggestion(JSON.stringify({ achievements: [], plans: entries }), content))
      .toBe(`### \u4e0b\u671f\u8ba1\u5212\u5efa\u8bae\n- ${entries[0]}\n- Second line\n- Third`);
  });
});

describe("confirmReview suggestions", () => {
  const store = new VaultStore("/unused-review-test-vault");

  beforeEach(() => {
    vi.clearAllMocks();
    persistence.setReviewSuggestion.mockReturnValue(true);
    vi.spyOn(store, "updateText").mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("confirms the review but discards the real mock gateway's echo", async () => {
    const mock = new MockAgentGateway();
    vi.spyOn(getGateway(), "chat").mockImplementation((id, prompt) => mock.chat(id, prompt));
    expect(await confirmReview(store, "app.db", "2026", content)).toEqual({ suggestion: "" });
    expect(persistence.markConfirmed).toHaveBeenCalledExactlyOnceWith("app.db", "2026", content, null);
    expect(persistence.setReviewSuggestion).not.toHaveBeenCalled();
  });

  it("persists only validated raw JSON and returns formatted structured AI output", async () => {
    const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      yield `\`\`\`json\n${raw}\n\`\`\``;
    });
    expect(await confirmReview(store, "app.db", "2026", ` ${content} `)).toEqual({ suggestion: formatted });
    expect(persistence.markConfirmed).toHaveBeenCalledTimes(1);
    expect(persistence.markConfirmed.mock.invocationCallOrder[0])
      .toBeLessThan(persistence.discardRevision.mock.invocationCallOrder[0]);
    expect(persistence.setReviewSuggestion).toHaveBeenCalledExactlyOnceWith("app.db", "2026", 7, content, raw);
    expect(chat.mock.calls[0][1]).toContain("### 成就卡建议"); // 新默认 prompt 为 Markdown 直出
  });

  it("returns no stale suggestion when the conditional store rejects an edit or deletion", async () => {
    persistence.setReviewSuggestion.mockReturnValue(false);
    vi.spyOn(getGateway(), "chat").mockImplementation(async function* () { yield raw; });
    expect(await confirmReview(store, "app.db", "2026", content)).toEqual({ suggestion: "" });
    expect(persistence.markConfirmed).toHaveBeenCalledTimes(1);
  });

  it("returns empty on AI failure", async () => {
    vi.spyOn(getGateway(), "chat").mockImplementation(async function* () { throw new Error("offline"); });
    expect(await confirmReview(store, "app.db", "2026", content)).toEqual({ suggestion: "" });
    expect(persistence.setReviewSuggestion).not.toHaveBeenCalled();
  });

  it("times out after five seconds and never persists late valid output", async () => {
    vi.useFakeTimers();
    const started = Promise.withResolvers<void>();
    const stalled = Promise.withResolvers<void>();
    vi.spyOn(getGateway(), "chat").mockImplementation(async function* () {
      started.resolve();
      await stalled.promise;
      yield raw;
    });
    const pending = confirmReview(store, "app.db", "2026", content);
    await started.promise;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toEqual({ suggestion: "" });
    stalled.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(persistence.setReviewSuggestion).not.toHaveBeenCalled();
    expect(persistence.markConfirmed).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
