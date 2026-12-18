import dayjs from "dayjs";
import { openDb } from "./db";

/** today 所在周的周一(周一起算)。 */
function mondayOf(today: string): dayjs.Dayjs {
  const end = dayjs(today).startOf("day");
  return end.subtract((end.day() + 6) % 7, "day");
}


/**
 * 单个习惯的本周 7 圆点:周一到周日每天的 done 布尔。
 * 以 today 所在周(周一起算)为范围;无记录的日子为 false。
 */
export function habitWeek(
  dbPath: string,
  habit: string,
  today: string
): boolean[] {
  const monday = mondayOf(today);
  const sunday = monday.add(6, "day");

  const db = openDb(dbPath);
  let rows: Array<{ date: string }>;
  try {
    rows = db
      .prepare(
        "SELECT date FROM habit_checks WHERE habit = ? AND done = 1 AND date >= ? AND date <= ?"
      )
      .all(
        habit,
        monday.format("YYYY-MM-DD"),
        sunday.format("YYYY-MM-DD")
      ) as Array<{ date: string }>;
  } finally {
    db.close();
  }
  const done = new Set(rows.map((r) => r.date));

  return Array.from({ length: 7 }, (_, i) =>
    done.has(monday.add(i, "day").format("YYYY-MM-DD"))
  );
}

export interface WeekDay {
  date: string;
  count: number;
  isToday: boolean;
  isFuture: boolean;
}

/**
 * 指定周的节奏条数据：周一到周日每天的完成打卡数。
 * weekOf 缺省为今天所在周，只有 today 标为今天，未来日期 count 恒为 0。
 */
export function weekRhythm(dbPath: string, today: string, weekOf = today): WeekDay[] {
  const todayDate = dayjs(today).format("YYYY-MM-DD");
  const monday = mondayOf(weekOf);
  const sunday = monday.add(6, "day").format("YYYY-MM-DD");
  const through = sunday < todayDate ? sunday : todayDate;

  const db = openDb(dbPath);
  let rows: Array<{ date: string; n: number }>;
  try {
    rows = db
      .prepare(
        "SELECT date, COUNT(*) AS n FROM habit_checks WHERE done = 1 AND date >= ? AND date <= ? GROUP BY date"
      )
      .all(
        monday.format("YYYY-MM-DD"),
        through
      ) as Array<{ date: string; n: number }>;
  } finally {
    db.close();
  }
  const byDate = new Map(rows.map((r) => [r.date, r.n]));

  return Array.from({ length: 7 }, (_, i) => {
    const date = monday.add(i, "day").format("YYYY-MM-DD");
    return {
      date,
      count: byDate.get(date) ?? 0,
      isToday: date === todayDate,
      isFuture: date > todayDate,
    };
  });
}
