import { describe, expect, it } from "vitest";
import { parseUrls } from "../worker/calendar";
import { parseIcs, wallToUtc } from "../worker/ics";

const TZ = "Asia/Kolkata";
const ics = (...events: string[]) =>
  ["BEGIN:VCALENDAR", "X-WR-CALNAME:Academic", "X-APPLE-CALENDAR-COLOR:#74a7ffff", ...events, "END:VCALENDAR"].join("\r\n");
const ev = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const ist = (s: string) => new Date(s + "+05:30").getTime();
const all = [Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1)] as const;

describe("ics", () => {
  it("reads name, color, TZID, UTC and all-day times", () => {
    const cal = parseIcs(
      ics(
        ev("UID:a", "SUMMARY:Lecture\\, CS", "LOCATION:H-105", "DTSTART;TZID=Asia/Kolkata:20261207T093000", "DTEND;TZID=Asia/Kolkata:20261207T110000"),
        ev("UID:b", "SUMMARY:Call", "DTSTART:20261207T120000Z", "DTEND:20261207T123000Z"),
        ev("UID:c", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20261225", "DTEND;VALUE=DATE:20261226"),
      ),
      TZ,
      ...all,
    );
    expect(cal.name).toBe("Academic");
    expect(cal.color).toBe("#74a7ff");
    expect(cal.events[0]).toMatchObject({ title: "Lecture, CS", location: "H-105", start: ist("2026-12-07T09:30:00"), end: ist("2026-12-07T11:00:00"), allDay: false });
    expect(cal.events[1]!.start).toBe(Date.UTC(2026, 11, 7, 12));
    expect(cal.events[2]).toMatchObject({ allDay: true, start: ist("2026-12-25T00:00:00"), end: ist("2026-12-26T00:00:00") });
  });

  it("expands weekly BYDAY rules with UNTIL, EXDATE and moved instances", () => {
    const cal = parseIcs(
      ics(
        ev(
          "UID:class",
          "SUMMARY:OS",
          "DTSTART;TZID=Asia/Kolkata:20261201T100000",
          "DTEND;TZID=Asia/Kolkata:20261201T113000",
          "RRULE:FREQ=WEEKLY;UNTIL=20261215T183000Z;BYDAY=TU,FR",
          "EXDATE;TZID=Asia/Kolkata:20261204T100000",
        ),
        ev("UID:class", "SUMMARY:OS (moved)", "RECURRENCE-ID;TZID=Asia/Kolkata:20261208T100000", "DTSTART;TZID=Asia/Kolkata:20261209T140000", "DTEND;TZID=Asia/Kolkata:20261209T153000"),
      ),
      TZ,
      ...all,
    );
    expect(cal.events.map((e) => [e.title, new Date(e.start).toISOString()])).toEqual([
      ["OS", "2026-12-01T04:30:00.000Z"], // Tue 1
      // Fri 4 excluded
      ["OS (moved)", "2026-12-09T08:30:00.000Z"], // Tue 8 moved to Wed 9 14:00
      ["OS", "2026-12-11T04:30:00.000Z"], // Fri 11
      ["OS", "2026-12-15T04:30:00.000Z"], // Tue 15 (until 16th 00:00 IST)
    ]);
  });

  it("honours COUNT, INTERVAL, cancelled events and the window", () => {
    const cal = parseIcs(
      ics(
        ev("UID:d", "SUMMARY:Standup", "DTSTART:20261201T033000Z", "DURATION:PT15M", "RRULE:FREQ=DAILY;COUNT=3"),
        ev("UID:e", "SUMMARY:Biweekly", "DTSTART;TZID=Asia/Kolkata:20261202T180000", "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3"),
        ev("UID:f", "SUMMARY:Gone", "STATUS:CANCELLED", "DTSTART:20261203T100000Z"),
      ),
      TZ,
      Date.UTC(2026, 11, 1),
      Date.UTC(2026, 11, 31),
    );
    const titles = cal.events.map((e) => e.title + " " + new Date(e.start).toISOString().slice(5, 10));
    expect(titles).toEqual(["Standup 12-01", "Standup 12-02", "Biweekly 12-02", "Standup 12-03", "Biweekly 12-16", "Biweekly 12-30"]);
    expect(cal.events[0]!.end - cal.events[0]!.start).toBe(15 * 60000);
  });

  it("converts wall time in DST zones", () => {
    // New York switches to EDT on 2026-03-08 at 02:00.
    expect(wallToUtc({ y: 2026, mo: 3, d: 7, h: 9, mi: 0, s: 0 }, "America/New_York")).toBe(Date.UTC(2026, 2, 7, 14));
    expect(wallToUtc({ y: 2026, mo: 3, d: 9, h: 9, mi: 0, s: 0 }, "America/New_York")).toBe(Date.UTC(2026, 2, 9, 13));
  });

  it("accepts webcal and comma or newline separated URL lists", () => {
    expect(parseUrls("webcal://a.test/x.ics, https://b.test/y.ics\nhttp://insecure.test/z")).toEqual(["https://a.test/x.ics", "https://b.test/y.ics"]);
  });
});
