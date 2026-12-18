export function quantityDisplayName(definition: { name: string; goalRel?: string; goalId?: string; unit?: string }): string {
  const owned = definition.goalRel || definition.goalId || /^Personal\/Goals\/\d{4}\/[^/]+\.md#g_/.test(definition.name);
  return owned ? `数量进度${definition.unit ? `（${definition.unit}）` : ""}` : definition.name;
}

export function quantitySourceName(source: string): string {
  return source === "bbdc" ? "不背单词" : source === "manual" ? "手动记录" : source === "legacy" ? "历史日汇总" : "同步来源";
}
