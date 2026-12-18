import { describe, it, expect } from "vitest";
import { parseXunjiKeyFromMd } from "@/lib/xunji/import-md";

/** 训记 Skill md 导入(spec 2026-09-24 §导入):从整份文档里提取训练数据 Key。 */
const FAKE_KEY = `xjllm_${"a1b2c3d4".repeat(6)}`;

describe("parseXunjiKeyFromMd", () => {
  it("从鉴权段提取 xjllm_ key", () => {
    const md = `# 训记训练数据 Open API Skill\n\n## 鉴权\n- 请求头: \`Authorization: Bearer ${FAKE_KEY}\`\n- 也兼容请求头 \`x-api-key\`。\n`;
    expect(parseXunjiKeyFromMd(md)).toBe(FAKE_KEY);
  });

  it("文档里有多个 key(xjfood_/xjbody_/xjtpl_)时只取 xjllm_", () => {
    const md = `Bearer xjfood_${"e5".repeat(24)}\nBearer ${FAKE_KEY}\nBearer xjbody_${"f6".repeat(24)}\n`;
    expect(parseXunjiKeyFromMd(md)).toBe(FAKE_KEY);
  });

  it("找不到 key 返回 null", () => {
    expect(parseXunjiKeyFromMd("# 没有 key 的文档")).toBeNull();
    expect(parseXunjiKeyFromMd("")).toBeNull();
  });

  it("过短的 xjllm_ 前缀不算 key", () => {
    expect(parseXunjiKeyFromMd("形如 xjllm_... 的密钥")).toBeNull();
  });
});
