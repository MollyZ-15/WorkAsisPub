import ICAL from "ical.js";
import { fromShanghai } from "./time";

type IcalComponent = InstanceType<typeof ICAL.Component>;
type IcalTime = InstanceType<typeof ICAL.Time>;

/** 远端日历事件。日期一律 Shanghai YYYY-MM-DD,时间 HH:mm;时间戳为 ISO(UTC)。 */
export interface RemoteItem {
  href: string;
  etag: string;
  uid: string;
  kind: "event";
  title: string;
  notes: string;
  startDate: string | null;
  endDate: string | null;
  allDay: boolean;
  startTime: string | null;
  recurrenceId: string | null;
  rrule: boolean;
  dtstamp: string | null;
}

const PRODID = "-//WorkAsis//CalDAV//CN";
const SHANGHAI_OFFSET_MS = 8 * 3600_000;

const pad2 = (n: number) => String(n).padStart(2, "0");
const wallDate = (t: IcalTime) => `${t.year}-${pad2(t.month)}-${pad2(t.day)}`;
const wallTime = (t: IcalTime) => `${pad2(t.hour)}:${pad2(t.minute)}`;

function parseRoot(ics: string): IcalComponent {
  return new ICAL.Component(ICAL.parse(ics));
}

function textProp(comp: IcalComponent, name: string): string {
  const v = comp.getFirstPropertyValue(name);
  return v == null ? "" : String(v);
}

function timeProp(comp: IcalComponent, name: string): IcalTime | null {
  const v = comp.getFirstPropertyValue(name);
  return v instanceof ICAL.Time ? v : null;
}

/** UTC 时刻换算 +8;floating/TZID 值按墙钟直接视为上海时间。 */
function shanghaiParts(t: IcalTime): { date: string; time: string } {
  if (t.zone && t.zone.tzid === "UTC") {
    const iso = new Date(t.toJSDate().getTime() + SHANGHAI_OFFSET_MS).toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
  return { date: wallDate(t), time: wallTime(t) };
}

function shanghaiDateOnly(t: IcalTime): string {
  return t.isDate ? wallDate(t) : shanghaiParts(t).date;
}

function dtstampOf(comp: IcalComponent): string | null {
  const d = timeProp(comp, "dtstamp");
  return d ? d.toJSDate().toISOString() : null;
}

function baseItem(href: string, etag: string, comp: IcalComponent): RemoteItem {
  const recurrence = timeProp(comp, "recurrence-id");
  return {
    href,
    etag,
    uid: textProp(comp, "uid"),
    kind: "event",
    title: textProp(comp, "summary"),
    notes: textProp(comp, "description"),
    startDate: null,
    endDate: null,
    allDay: false,
    startTime: null,
    recurrenceId: recurrence ? shanghaiDateOnly(recurrence) : null,
    rrule: comp.hasProperty("rrule"),
    dtstamp: dtstampOf(comp),
  };
}

function parseEvent(href: string, etag: string, comp: IcalComponent): RemoteItem {
  const item = baseItem(href, etag, comp);
  const start = timeProp(comp, "dtstart");
  if (start) {
    if (start.isDate) {
      item.allDay = true;
      item.startDate = wallDate(start);
      const end = timeProp(comp, "dtend");
      if (end) {
        // 全天事件 DTEND 为排他日期,转为含当天在内的最后一天
        const inclusive = end.clone();
        inclusive.adjust(-1, 0, 0, 0);
        item.endDate = wallDate(inclusive);
      } else {
        item.endDate = item.startDate;
      }
    } else {
      const parts = shanghaiParts(start);
      item.startDate = parts.date;
      item.startTime = parts.time;
      const end = timeProp(comp, "dtend");
      // 只认 DTEND,不回退 DURATION:苹果端写出的对象总是带 DTEND
      item.endDate = end ? shanghaiParts(end).date : item.startDate;
    }
  }
  return item;
}

/** 解析一个日历对象。主组件与每个 RECURRENCE-ID 覆盖实例各返回一条;重复规则只标记 rrule,实例展开由客户端完成。 */
export function parseCalendarObject(href: string, etag: string, ics: string): RemoteItem[] {
  const root = parseRoot(ics);
  return [
    ...root.getAllSubcomponents("vevent").map((c) => parseEvent(href, etag, c)),
  ];
}

function newCalendar(): IcalComponent {
  const cal = new ICAL.Component("vcalendar");
  cal.addPropertyWithValue("version", "2.0");
  cal.addPropertyWithValue("prodid", PRODID);
  return cal;
}

function utcNow(): IcalTime {
  return ICAL.Time.fromJSDate(new Date(), true);
}

function shanghaiWallTime(date: string, time: string): IcalTime {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  return ICAL.Time.fromData({ year, month, day, hour, minute, second: 0, isDate: false });
}

/** 把绝对时刻转回上海墙钟的 ICAL.Time(floating,配合 TZID 参数输出)。 */
function instantToShanghaiWall(d: Date): IcalTime {
  const iso = new Date(d.getTime() + SHANGHAI_OFFSET_MS).toISOString();
  return ICAL.Time.fromData({
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)),
    day: Number(iso.slice(8, 10)),
    hour: Number(iso.slice(11, 13)),
    minute: Number(iso.slice(14, 16)),
    second: 0,
    isDate: false,
  });
}

export function buildEvent(input: { uid: string; title: string; notes: string; date: string; startTime: string; durationMinutes: number }): string {
  const event = new ICAL.Component("vevent");
  event.addPropertyWithValue("uid", input.uid);
  event.addPropertyWithValue("dtstamp", utcNow());
  event.addPropertyWithValue("summary", input.title);
  if (input.notes) event.addPropertyWithValue("description", input.notes);
  event.addPropertyWithValue("dtstart", shanghaiWallTime(input.date, input.startTime)).setParameter("tzid", "Asia/Shanghai");
  const endInstant = new Date(fromShanghai(input.date, input.startTime).getTime() + input.durationMinutes * 60_000);
  event.addPropertyWithValue("dtend", instantToShanghaiWall(endInstant)).setParameter("tzid", "Asia/Shanghai");
  const cal = newCalendar();
  cal.addSubcomponent(event);
  return cal.toString();
}

/** 修改 VEVENT 的标题/备注/日期/开始时间;移动开始时间时保持时长不变。更新 DTSTAMP,其余字段(含 UID、VALARM)原样保留。 */
export function patchEventFields(ics: string, patch: { title?: string; notes?: string; date?: string; startTime?: string }): string {
  const root = parseRoot(ics);
  const event = root.getFirstSubcomponent("vevent");
  if (!event) throw new Error("ical: 对象中没有 VEVENT");
  if (patch.title !== undefined) event.updatePropertyWithValue("summary", patch.title);
  if (patch.notes !== undefined) {
    if (patch.notes) event.updatePropertyWithValue("description", patch.notes);
    else event.removeAllProperties("description");
  }
  if (patch.date !== undefined || patch.startTime !== undefined) {
    const prop = event.getFirstProperty("dtstart");
    const oldStart = prop?.getFirstValue();
    if (!(oldStart instanceof ICAL.Time)) throw new Error("ical: VEVENT 缺少 DTSTART,无法修改时间");
    // 未指定的字段按上海墙钟回退(UTC 值先换算,避免直接用原始 UTC 分量导致日期偏移)
    const oldParts = shanghaiParts(oldStart);
    const [year, month, day] = (patch.date ?? (oldStart.isDate ? wallDate(oldStart) : oldParts.date)).split("-").map(Number);
    let newStart: IcalTime;
    if (oldStart.isDate) {
      // 全天事件没有墙钟时间,startTime 补丁在此被有意忽略
      newStart = ICAL.Time.fromData({ year, month, day, isDate: true });
    } else {
      const [hour, minute] = (patch.startTime ?? oldParts.time).split(":").map(Number);
      newStart = ICAL.Time.fromData({ year, month, day, hour, minute, second: 0, isDate: false });
    }
    const startProp = event.updatePropertyWithValue("dtstart", newStart);
    // 统一约定:带时间的值显式标注上海时区(原 UTC 值转为上海墙钟)
    if (!newStart.isDate && !startProp.getParameter("tzid")) startProp.setParameter("tzid", "Asia/Shanghai");
    const endProp = event.getFirstProperty("dtend");
    const oldEnd = endProp?.getFirstValue();
    if (endProp && oldEnd instanceof ICAL.Time) {
      const newEnd = oldEnd.clone();
      newEnd.addDuration(newStart.subtractDate(oldStart));
      const updated = event.updatePropertyWithValue("dtend", newEnd);
      if (!newEnd.isDate && !updated.getParameter("tzid")) updated.setParameter("tzid", "Asia/Shanghai");
    }
  }
  event.updatePropertyWithValue("dtstamp", utcNow());
  return root.toString();
}
