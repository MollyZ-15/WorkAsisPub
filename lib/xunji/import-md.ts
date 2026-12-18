/**
 * 训记 Skill md 导入(spec 2026-09-24):训记 App 申请 Open API 后给出
 * 整份 Skill 文档,训练数据 Key 形如 `xjllm_` + 48 位 hex,写在
 * 「## 鉴权」段的 Bearer 头里。文档里可能同时有 xjfood_/xjbody_/xjtpl_
 * 等其他 key,只取训练数据的 xjllm_。纯字符串解析,浏览器/服务端通用。
 */

const KEY_RE = /xjllm_[0-9a-f]{20,}/;

export function parseXunjiKeyFromMd(text: string): string | null {
  const m = KEY_RE.exec(text);
  return m === null ? null : m[0];
}
