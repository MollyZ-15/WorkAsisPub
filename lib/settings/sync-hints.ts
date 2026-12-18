/**
 * 同步集成的轻提示匹配（spec 7.3）：纯函数，组件只负责 fetch 与展示。
 * 目前只有不背单词（bbdc）一个通道；新集成在这里扩展匹配器。
 * ADR-0001：身份与绑定一律 id；显示名只作「要不要提示」的建议启发，
 * 不作匹配键，也不被发明（未绑定时 quantity 为 null，引导去设置页明确选择）。
 */

export interface SyncChannelStatus {
  configured: boolean;
  binding?: { habit: string; quantity: string } | null;
}

/** 习惯保存后的绑定建议：已连接、名称启发命中且未绑定到该习惯 id 时触发。 */
export function habitSyncSuggestion(
  status: SyncChannelStatus,
  habit: { id: string; name: string },
): { habit: string; quantity: string | null } | null {
  if (!status.configured) return null;
  if (status.binding?.habit === habit.id) return null;
  if (!habit.name.includes("单词")) return null;
  return { habit: habit.id, quantity: status.binding?.quantity ?? null };
}

export type QuantitySyncHint = "synced" | "unbound" | "connect" | null;

/** 目标表单数量的徽标/引导：synced 自动同步中；unbound 已连接未绑定；connect 未连接。 */
export function quantitySyncHint(
  status: SyncChannelStatus,
  quantity: { id: string; name: string },
): QuantitySyncHint {
  if (!quantity.name.includes("单词")) return null;
  if (!status.configured) return "connect";
  if (status.binding && status.binding.quantity === quantity.id) return "synced";
  return "unbound";
}
