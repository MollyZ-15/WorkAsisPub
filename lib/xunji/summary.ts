/**
 * 训记按日训练 → 打卡概要段(spec 2026-09-24):res.trains 聚合为
 * TrainDay(时长/动作数/组数/容量),segmentFor 生成一行概要备注。
 * 时长 Σ(end-start),缺时间按组 time(秒)兜底;容量 Σ weight×reps,
 * 非法数值按 0;有容量前缀「力量训练」,纯有氧「训练」。
 */

export interface XunjiSet {
  weight?: string | number;
  reps?: string | number;
  /** 秒 */
  time?: number;
  metrics?: unknown;
}

export interface XunjiMovement {
  name?: string;
  sets?: XunjiSet[];
  metrics?: unknown;
}

export interface XunjiTrain {
  datestr?: string;
  /** 毫秒时间戳 */
  start?: number;
  end?: number;
  started_at?: number;
  ended_at?: number;
  movements?: XunjiMovement[];
}

export interface TrainDay {
  /** 总时长(分钟,四舍五入);完全无时间信息为 null */
  minutes: number | null;
  movements: number;
  sets: number;
  volumeKg: number;
}

function num(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 无训练返回 null(当天不打卡)。 */
export function summarizeTrains(trains: XunjiTrain[]): TrainDay | null {
  if (trains.length === 0) return null;
  let ms = 0;
  let timed = false;
  let movements = 0;
  let sets = 0;
  let volumeKg = 0;
  for (const t of trains) {
    const start = t.start ?? t.started_at;
    const end = t.end ?? t.ended_at;
    if (typeof start === "number" && typeof end === "number" && end > start) {
      ms += end - start;
      timed = true;
    }
    let setSec = 0;
    for (const m of t.movements ?? []) {
      movements += 1;
      for (const s of m.sets ?? []) {
        sets += 1;
        volumeKg += num(s.weight) * num(s.reps);
        if (typeof s.time === "number" && s.time > 0) setSec += s.time;
      }
    }
    if (!timed && setSec > 0) ms += setSec * 1000;
  }
  return {
    minutes: ms > 0 ? Math.round(ms / 60_000) : null,
    movements,
    sets,
    volumeKg: Math.round(volumeKg),
  };
}

/** 一行概要:「力量训练 92 分钟(8 动作·32 组·容量 8600kg)」;无组数(纯有氧)省略括号。 */
export function segmentFor(day: TrainDay): string {
  const prefix = day.volumeKg > 0 ? "力量训练" : "训练";
  const duration = day.minutes !== null ? ` ${day.minutes} 分钟` : "";
  const detail = day.sets > 0 ? `(${day.movements} 动作·${day.sets} 组·容量 ${day.volumeKg}kg)` : "";
  return `${prefix}${duration}${detail}`;
}
