"use client";

import type { Dispatch, SetStateAction } from "react";
import type { Schedule } from "@/lib/plan-view";
import RangeCalendar from "./RangeCalendar";

/**
 * 排期块：精度 + 开始日期 + 结束日期。Life 与 Work 共用同一份，不再各写一套。
 *
 * **状态是三个裸字符串，不是一个 `Schedule` 对象。** 这是刻意的：`end` 为空字符串
 * 表示「同一天」，与 `end === start` 在语义上不同（前者是用户还没填，后者是填了同一天）。
 * 压成一个 `Schedule` 就分不出这两种，`PlanDialog` 的草稿恢复与脏检查都会跟着变味。
 * 落盘时才用 `toSchedule()` 收敛。
 */
export interface ScheduleFieldsValue {
  precision: "none" | "month" | "day";
  start: string;
  end: string;
}

/** 区间 → 表单值。未排期落成空的精度与空的起止。 */
export function fromSchedule(schedule: Schedule): ScheduleFieldsValue {
  return schedule.precision === "none"
    ? { precision: "none", start: "", end: "" }
    : { precision: schedule.precision, start: schedule.start, end: schedule.end };
}

/**
 * 值跟着精度走。两个格式不通用，不换算就会出岔子：`2026-09-20` 装不进 month 输入框，
 * 浏览器把框显示成空的、却仍拦着提交——用户看到两个空框，点保存没反应。
 *
 * 日 → 月截到月份（用户本来就是这个月的事）；月 → 日没有「哪一天」可推，只能清空，
 * 逼用户自己选。空值在哪种精度下都还是空。
 */
function toPrecision(
  value: string,
  precision: "none" | "month" | "day",
): string {
  if (precision === "none" || value === "") return "";
  if (precision === "month") return value.slice(0, 7);
  return value.length === 10 ? value : "";
}

/** 表单值 → 区间。没填开始日期就是未排期；结束日期留空按开始日期算。 */
export function toSchedule(value: ScheduleFieldsValue): Schedule {
  if (value.start === "") return { precision: "none" };
  return {
    precision: value.precision === "month" ? "month" : "day",
    start: value.start,
    end: value.end || value.start,
  };
}

const input =
  "min-w-0 w-full rounded-lg border border-[var(--border)] bg-transparent px-2.5 py-[7px] text-base font-normal md:text-xs focus-visible:outline-2 focus-visible:outline-[var(--primary)]";

export function ScheduleFields({
  value,
  onChange,
  requiredStart = false,
  precisionControl = false,
  name,
}: {
  value: ScheduleFieldsValue;
  /**
   * 必须是能拿到「上一个值」的更新函数（React 的 setState 就是）。
   *
   * 起止两个输入框在**同一次渲染**里共享同一个 `value` 快照：若各自按
   * `onChange({ ...value, ... })` 覆盖，后一个会把前一个的修改抹掉。三个独立
   * `useState` 时没有这个问题——合成一个对象之后就必须走函数式更新。
   */
  onChange: Dispatch<SetStateAction<ScheduleFieldsValue>>;
  /** 开始日期必填，且必须是日精度（Life 的硬截止计划走这条路） */
  requiredStart?: boolean;
  /** 显式给出「不设 / 按月 / 按日」三选一。Life 不传（精度由输入框类型推出来），Work 传。 */
  precisionControl?: boolean;
  /** 单选组的 name；同页出现两个弹窗时不能重名 */
  name: string;
}) {
  return (
    <div className="grid gap-2.5">
      {precisionControl && (
        <fieldset className="flex gap-1 rounded-[10px] bg-[var(--muted)] p-1">
          <legend className="sr-only">排期精度</legend>
          {(["none", "month", "day"] as const).map((option) => (
            <label
              key={option}
              className={`min-h-8 flex-1 cursor-pointer rounded-lg border border-[var(--border)] px-2.5 py-1 text-center ${
                value.precision === option ? "bg-[var(--card)] font-semibold" : ""
              }`}
            >
              <input
                type="radio"
                name={name}
                value={option}
                checked={value.precision === option}
                onChange={() =>
                  onChange((prev) => ({
                    precision: option,
                    start: toPrecision(prev.start, option),
                    end: toPrecision(prev.end, option),
                  }))
                }
                className="sr-only"
              />
              {option === "none" ? "不设" : option === "month" ? "按月" : "按日"}
            </label>
          ))}
        </fieldset>
      )}
      {value.precision === "month" ? (
        <div className="grid grid-cols-2 gap-2.5">
          <label className="grid min-w-0 gap-1.5">
            开始日期（可选）
            <input
              required={requiredStart || value.end !== ""}
              type="month"
              value={value.start}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, start: e.target.value }))
              }
              className={input}
            />
          </label>
          <label className="grid min-w-0 gap-1.5">
            结束日期（可选）
            <input
              type="month"
              min={value.start}
              value={value.end}
              onChange={(e) => onChange((prev) => ({ ...prev, end: e.target.value }))}
              className={input}
            />
          </label>
        </div>
      ) : (
        // 日精度：日历点选起止（点一个=单日，再点=区间）；只写草稿，由弹窗保存统一提交。
        <div className="grid min-w-0 gap-1.5">
          <span>排期{requiredStart ? "" : "（可选）"}</span>
          <RangeCalendar
            value={value.start ? { start: value.start, end: value.end || value.start } : null}
            onSelect={({ start, end }) =>
              onChange((prev) => ({ ...prev, start, end, precision: "day" }))
            }
            onClear={() =>
              onChange((prev) => ({
                ...prev,
                start: "",
                end: "",
                precision: precisionControl ? prev.precision : "none",
              }))
            }
          />
        </div>
      )}
    </div>
  );
}

export default ScheduleFields;
