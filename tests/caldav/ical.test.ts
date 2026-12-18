import { describe, expect, it } from "vitest";
import { fromShanghai, shanghaiToday, toShanghaiDate } from "@/lib/caldav/time";
import { buildEvent, parseCalendarObject, patchEventFields } from "@/lib/caldav/ical";

const CRLF = "\r\n";
const wrap = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//Test//CN", ...lines, "END:VCALENDAR"].join(CRLF) + CRLF;

describe("time helpers", () => {
  it("converts UTC instants to Shanghai dates across midnight", () => {
    expect(toShanghaiDate(new Date("2026-09-11T15:59:59Z"))).toBe("2026-09-11");
    expect(toShanghaiDate(new Date("2026-09-11T16:00:00Z"))).toBe("2026-09-12");
    expect(shanghaiToday(new Date("2026-01-01T00:00:00Z"))).toBe("2026-01-01");
  });
  it("builds Shanghai wall-clock instants from date/time strings", () => {
    expect(fromShanghai("2026-09-11").toISOString()).toBe("2026-09-10T16:00:00.000Z");
    expect(fromShanghai("2026-09-11", "09:30").toISOString()).toBe("2026-09-11T01:30:00.000Z");
    expect(toShanghaiDate(fromShanghai("2026-09-11", "23:59"))).toBe("2026-09-11");
  });
});

describe("parseCalendarObject: VEVENT", () => {
  it("parses an all-day event, converting exclusive DTEND to an inclusive endDate", () => {
    const ics = wrap(
      "BEGIN:VEVENT",
      "UID:evt-allday",
      "DTSTAMP:20260901T000000Z",
      "DTSTART;VALUE=DATE:20260911",
      "DTEND;VALUE=DATE:20260912",
      "SUMMARY:体检日",
      "END:VEVENT",
    );
    expect(parseCalendarObject("/cal/1.ics", "etag-1", ics)).toEqual([
      {
        href: "/cal/1.ics",
        etag: "etag-1",
        uid: "evt-allday",
        kind: "event",
        title: "体检日",
        notes: "",
        startDate: "2026-09-11",
        endDate: "2026-09-11",
        allDay: true,
        startTime: null,
        recurrenceId: null,
        rrule: false,
        dtstamp: "2026-09-01T00:00:00.000Z",
      },
    ]);
  });

  it("parses a multi-day all-day event as an inclusive date span", () => {
    const ics = wrap(
      "BEGIN:VEVENT",
      "UID:evt-span",
      "DTSTAMP:20260901T000000Z",
      "DTSTART;VALUE=DATE:20260911",
      "DTEND;VALUE=DATE:20260914",
      "SUMMARY:出游",
      "END:VEVENT",
    );
    const [item] = parseCalendarObject("/cal/2.ics", "e", ics);
    expect(item.startDate).toBe("2026-09-11");
    expect(item.endDate).toBe("2026-09-13");
    expect(item.allDay).toBe(true);
  });

  it("parses a timed event with TZID=Asia/Shanghai and unescapes text", () => {
    const ics = wrap(
      "BEGIN:VEVENT",
      "UID:evt-timed",
      "DTSTAMP:20260901T000000Z",
      "DTSTART;TZID=Asia/Shanghai:20260911T090000",
      "DTEND;TZID=Asia/Shanghai:20260911T103000",
      "SUMMARY:项目周会",
      "DESCRIPTION:第一行\\n第二行\\, 含逗号\\;分号",
      "END:VEVENT",
    );
    const [item] = parseCalendarObject("/cal/3.ics", "e", ics);
    expect(item.allDay).toBe(false);
    expect(item.startDate).toBe("2026-09-11");
    expect(item.startTime).toBe("09:00");
    expect(item.endDate).toBe("2026-09-11");
    expect(item.notes).toBe("第一行\n第二行, 含逗号;分号");
  });

  it("converts UTC date-times to Shanghai wall clock", () => {
    const ics = wrap(
      "BEGIN:VEVENT",
      "UID:evt-utc",
      "DTSTAMP:20260901T000000Z",
      "DTSTART:20260911T160000Z",
      "DTEND:20260911T170000Z",
      "SUMMARY:跨零点",
      "END:VEVENT",
    );
    const [item] = parseCalendarObject("/cal/4.ics", "e", ics);
    expect(item.startDate).toBe("2026-09-12");
    expect(item.startTime).toBe("00:00");
    expect(item.endDate).toBe("2026-09-12");
    expect(item.allDay).toBe(false);
  });

  it("returns master and RECURRENCE-ID override instances separately", () => {
    const ics = wrap(
      "BEGIN:VEVENT",
      "UID:evt-rec",
      "DTSTAMP:20260901T000000Z",
      "DTSTART;TZID=Asia/Shanghai:20260907T090000",
      "DTEND;TZID=Asia/Shanghai:20260907T100000",
      "RRULE:FREQ=WEEKLY",
      "SUMMARY:每周站立会",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:evt-rec",
      "RECURRENCE-ID;TZID=Asia/Shanghai:20260914T090000",
      "DTSTAMP:20260901T000000Z",
      "DTSTART;TZID=Asia/Shanghai:20260914T093000",
      "DTEND;TZID=Asia/Shanghai:20260914T103000",
      "SUMMARY:每周站立会(改期)",
      "END:VEVENT",
    );
    const items = parseCalendarObject("/cal/5.ics", "e", ics);
    expect(items).toHaveLength(2);
    expect(items[0].rrule).toBe(true);
    expect(items[0].recurrenceId).toBeNull();
    expect(items[0].startTime).toBe("09:00");
    expect(items[1].rrule).toBe(false);
    expect(items[1].recurrenceId).toBe("2026-09-14");
    expect(items[1].uid).toBe("evt-rec");
    expect(items[1].title).toBe("每周站立会(改期)");
    expect(items[1].startTime).toBe("09:30");
  });
});

describe("parseCalendarObject: VTODO", () => {
  it("ignores a completed reminder without importing it", () => {
    const ics = wrap(
      "BEGIN:VTODO",
      "UID:todo-1",
      "DTSTAMP:20260901T000000Z",
      "SUMMARY:给妈妈打电话",
      "DUE;VALUE=DATE:20260910",
      "STATUS:COMPLETED",
      "COMPLETED:20260910T020304Z",
      "END:VTODO",
    );
    expect(parseCalendarObject("/rem/1.ics", "etag-t", ics)).toEqual([]);
  });

  it("ignores an open reminder", () => {
    const ics = wrap(
      "BEGIN:VTODO",
      "UID:todo-2",
      "DTSTAMP:20260901T000000Z",
      "SUMMARY:买水果\\, 酸奶\\; 面包",
      "DESCRIPTION:备注第一行\\n第二行",
      "DUE;TZID=Asia/Shanghai:20260912T180000",
      "STATUS:NEEDS-ACTION",
      "END:VTODO",
    );
    expect(parseCalendarObject("/rem/2.ics", "e", ics)).toEqual([]);
  });

  it("tolerates a reminder with no DTSTART, no DUE and no STATUS", () => {
    const ics = wrap("BEGIN:VTODO", "UID:todo-3", "DTSTAMP:20260901T000000Z", "SUMMARY:随手记", "END:VTODO");
    expect(parseCalendarObject("/rem/3.ics", "e", ics)).toEqual([]);
  });
});

describe("buildEvent", () => {
  it("builds a timed Shanghai event that round-trips", () => {
    const ics = buildEvent({ uid: "e-1", title: "评审会", notes: "", date: "2026-09-11", startTime: "09:30", durationMinutes: 60 });
    expect(ics).toContain("DTSTART;TZID=Asia/Shanghai:20260911T093000");
    expect(ics).toContain("DTEND;TZID=Asia/Shanghai:20260911T103000");
    expect(ics).toMatch(/DTSTAMP:\d{8}T\d{6}Z/);
    const [item] = parseCalendarObject("/cal/new.ics", "e", ics);
    expect(item.kind).toBe("event");
    expect(item.allDay).toBe(false);
    expect(item.startDate).toBe("2026-09-11");
    expect(item.startTime).toBe("09:30");
    expect(item.endDate).toBe("2026-09-11");
  });

  it("handles durations that cross midnight", () => {
    const ics = buildEvent({ uid: "e-2", title: "跨天", notes: "备注", date: "2026-09-11", startTime: "23:30", durationMinutes: 60 });
    expect(ics).toContain("DTEND;TZID=Asia/Shanghai:20260912T003000");
    const [item] = parseCalendarObject("/cal/late.ics", "e", ics);
    expect(item.startDate).toBe("2026-09-11");
    expect(item.endDate).toBe("2026-09-12");
    expect(item.notes).toBe("备注");
  });
});

describe("patchEventFields", () => {
  const base = wrap(
    "BEGIN:VEVENT",
    "UID:evt-p",
    "DTSTAMP:20260101T000000Z",
    "DTSTART;TZID=Asia/Shanghai:20260911T090000",
    "DTEND;TZID=Asia/Shanghai:20260911T100000",
    "SUMMARY:旧标题",
    "DESCRIPTION:旧备注",
    "BEGIN:VALARM",
    "TRIGGER:-PT15M",
    "ACTION:DISPLAY",
    "END:VALARM",
    "END:VEVENT",
  );

  it("patches title, notes, date and startTime while preserving UID, VALARM and duration", () => {
    const patched = patchEventFields(base, { title: "新标题", notes: "新备注", date: "2026-09-12", startTime: "14:00" });
    expect(patched).toContain("UID:evt-p");
    expect(patched).toContain("BEGIN:VALARM");
    expect(patched).toContain("DTSTART;TZID=Asia/Shanghai:20260912T140000");
    expect(patched).toContain("DTEND;TZID=Asia/Shanghai:20260912T150000");
    expect(patched).not.toContain("DTSTAMP:20260101T000000Z");
    const [item] = parseCalendarObject("/cal/p.ics", "e", patched);
    expect(item.title).toBe("新标题");
    expect(item.notes).toBe("新备注");
    expect(item.startDate).toBe("2026-09-12");
    expect(item.startTime).toBe("14:00");
    expect(item.endDate).toBe("2026-09-12");
  });

  it("patches only the fields given, keeping the rest", () => {
    const patched = patchEventFields(base, { title: "只改标题" });
    expect(patched).toContain("DTSTART;TZID=Asia/Shanghai:20260911T090000");
    expect(patched).toContain("DESCRIPTION:旧备注");
    const [item] = parseCalendarObject("/cal/p.ics", "e", patched);
    expect(item.title).toBe("只改标题");
    expect(item.startTime).toBe("09:00");
  });

  describe("UTC DTSTART fixture: unpatched fields fall back to Shanghai wall clock", () => {
    // 2026-09-11 16:00-17:00 UTC = 上海 2026-09-12 00:00-01:00
    const utcBase = wrap(
      "BEGIN:VEVENT",
      "UID:evt-utc-p",
      "DTSTAMP:20260101T000000Z",
      "DTSTART:20260911T160000Z",
      "DTEND:20260911T170000Z",
      "SUMMARY:跨零点事件",
      "END:VEVENT",
    );

    it("patch startTime only: keeps the Shanghai date, not the raw UTC date", () => {
      const patched = patchEventFields(utcBase, { startTime: "14:00" });
      expect(patched).toContain("DTSTART;TZID=Asia/Shanghai:20260912T140000");
      expect(patched).toContain("DTEND;TZID=Asia/Shanghai:20260912T150000");
      const [item] = parseCalendarObject("/cal/up.ics", "e", patched);
      expect(item.startDate).toBe("2026-09-12");
      expect(item.startTime).toBe("14:00");
      expect(item.endDate).toBe("2026-09-12");
    });

    it("patch date only: keeps the Shanghai time, not the raw UTC time", () => {
      const patched = patchEventFields(utcBase, { date: "2026-09-20" });
      expect(patched).toContain("DTSTART;TZID=Asia/Shanghai:20260920T000000");
      expect(patched).toContain("DTEND;TZID=Asia/Shanghai:20260920T010000");
      const [item] = parseCalendarObject("/cal/up.ics", "e", patched);
      expect(item.startDate).toBe("2026-09-20");
      expect(item.startTime).toBe("00:00");
    });
  });
});
