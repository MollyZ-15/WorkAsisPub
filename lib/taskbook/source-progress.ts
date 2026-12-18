import type { JournalEntry, JournalSeries } from "../goals/journal";

/** Presentation only: these totals never create task or quantity facts. */
export function sourceProgressSeries(records: JournalEntry[], tasks?: JournalSeries | JournalSeries[], goalNames: Record<string, string> = {}): JournalSeries[] {
  const taskGroups = tasks ? Array.isArray(tasks) ? tasks : [tasks] : [];
  const groups = new Map<string, JournalEntry[]>();
  const seen = new Set<string>();
  for (const record of records) {
    const source = record.automatic;
    if (!source || seen.has(source.recordId)) continue;
    seen.add(source.recordId);
    const key = JSON.stringify([record.targets[0], source.unit]);
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  if (!groups.size) return taskGroups;
  const mergedTasks = new Set<JournalSeries>();
  const result = [...groups.values()].map(rows => {
    const unit = rows[0].automatic!.unit;
    const goal = rows[0].targets[0];
    const name = `${goalNames[goal] ? `${goalNames[goal]} · ` : ""}实际数量（每日）`;
    const points = rows.map(row => ({ date: row.date, value: row.automatic!.value, source: row.automatic!.recordId, start: 0, text: row.text }));
    for (const task of taskGroups.filter(task => task.unit === unit && (task.goalRel ? task.goalRel === goal : groups.size === 1))) {
      points.push(...task.points.map(point => ({ ...point, text: point.text ?? "" })));
      mergedTasks.add(task);
    }
    const totals = new Map<string, JournalSeries["points"][number]>();
    for (const point of points) {
      const key = point.date;
      const total = totals.get(key);
      if (total) {
        total.value += point.value;
        total.date = total.date > point.date ? total.date : point.date;
        total.text += `\n${point.text}`;
      } else totals.set(key, { ...point });
    }
    return { name, unit, points: [...totals.values()].sort((a, b) => a.date.localeCompare(b.date)) };
  });
  result.push(...taskGroups.filter(task => !mergedTasks.has(task)));
  return result;
}
