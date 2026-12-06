/**
 * Minimal iCalendar (RFC 5545) reader for published calendars (iCloud, Google).
 * Handles TZID / UTC / floating / all-day times, RRULE (DAILY, WEEKLY+BYDAY,
 * MONTHLY, YEARLY with INTERVAL, COUNT, UNTIL), EXDATE, RECURRENCE-ID overrides
 * and cancelled events. Expansion happens in local wall-clock time, then converts
 * to UTC, so DST zones stay correct.
 */

export interface IcsEvent {
  uid: string;
  title: string;
  location: string;
  /** UTC ms. All-day events start at local midnight of `tz`. */
  start: number;
  end: number;
  allDay: boolean;
}

export interface IcsCalendar {
  name: string;
  color: string | null;
  events: IcsEvent[];
}

interface Wall {
  y: number;
  mo: number; // 1-12
  d: number;
  h: number;
  mi: number;
  s: number;
}

interface Stamp {
  wall: Wall;
  zone: string | "UTC";
  allDay: boolean;
}

interface Raw {
  uid: string;
  title: string;
  location: string;
  start?: Stamp;
  end?: Stamp;
  durationMs?: number;
  rrule?: Record<string, string>;
  exdates: Set<number>;
  recurrenceId?: number;
  cancelled: boolean;
}

// ---------- time zones ----------

const offsetCache = new Map<string, Intl.DateTimeFormat>();

/** Offset of `zone` from UTC at instant `utcMs`, in ms. */
function zoneOffset(zone: string, utcMs: number): number {
  let fmt = offsetCache.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    offsetCache.set(zone, fmt);
  }
  const p: Record<string, number> = {};
  for (const part of fmt.formatToParts(new Date(utcMs))) if (part.type !== "literal") p[part.type] = Number(part.value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - utcMs;
}

/** Wall-clock time in `zone` to UTC ms (two-pass to settle across DST edges). */
export function wallToUtc(w: Wall, zone: string): number {
  const naive = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  if (zone === "UTC") return naive;
  let utc = naive - zoneOffset(zone, naive);
  utc = naive - zoneOffset(zone, utc);
  return utc;
}

function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// ---------- parsing ----------

function unfold(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function unescape(v: string): string {
  return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}

function parseStamp(value: string, params: string, fallbackZone: string): Stamp {
  const v = value.trim();
  const wall: Wall = { y: +v.slice(0, 4), mo: +v.slice(4, 6), d: +v.slice(6, 8), h: 0, mi: 0, s: 0 };
  if (/VALUE=DATE(?!-TIME)/i.test(params) || v.length === 8) return { wall, zone: fallbackZone, allDay: true };
  wall.h = +v.slice(9, 11);
  wall.mi = +v.slice(11, 13);
  wall.s = +v.slice(13, 15) || 0;
  if (v.endsWith("Z")) return { wall, zone: "UTC", allDay: false };
  const tz = /TZID=([^;:]+)/i.exec(params);
  const zone = tz && validZone(tz[1]!.replace(/"/g, "")) ? tz[1]!.replace(/"/g, "") : fallbackZone;
  return { wall, zone, allDay: false };
}

function stampUtc(s: Stamp): number {
  return wallToUtc(s.wall, s.zone);
}

/** ISO 8601 duration ("PT1H30M", "P1D") to ms. */
function parseDuration(v: string): number {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return 0;
  const ms = (+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 86400000 + +(m[4] ?? 0) * 3600000 + +(m[5] ?? 0) * 60000 + +(m[6] ?? 0) * 1000;
  return m[1] === "-" ? -ms : ms;
}

export function parseIcs(text: string, zone: string, windowStart: number, windowEnd: number): IcsCalendar {
  const raws: Raw[] = [];
  let name = "";
  let color: string | null = null;
  let calZone = zone;
  let ev: Raw | null = null;
  let depth = 0; // skip nested components (VALARM, VTIMEZONE)

  for (const line of unfold(text)) {
    if (line.startsWith("BEGIN:")) {
      if (line === "BEGIN:VEVENT") {
        if (raws.length >= MAX_VEVENTS) break; // bound work on huge or hostile feeds
        ev = { uid: "", title: "", location: "", exdates: new Set(), cancelled: false };
      }
      else if (ev) depth++;
      continue;
    }
    if (line.startsWith("END:")) {
      if (line === "END:VEVENT" && ev) {
        raws.push(ev);
        ev = null;
      } else if (ev && depth) depth--;
      continue;
    }
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const head = line.slice(0, idx);
    const value = line.slice(idx + 1);
    const semi = head.indexOf(";");
    const key = (semi < 0 ? head : head.slice(0, semi)).toUpperCase();
    const params = semi < 0 ? "" : head.slice(semi + 1);

    if (!ev) {
      if (key === "X-WR-CALNAME") name = unescape(value);
      else if (key === "X-APPLE-CALENDAR-COLOR" && /^#[0-9a-f]{6}/i.test(value)) color = value.slice(0, 7);
      else if (key === "X-WR-TIMEZONE" && validZone(value.trim())) calZone = value.trim();
      continue;
    }
    if (depth) continue;
    switch (key) {
      case "UID":
        ev.uid = value.trim();
        break;
      case "SUMMARY":
        ev.title = unescape(value);
        break;
      case "LOCATION":
        ev.location = unescape(value);
        break;
      case "DTSTART":
        ev.start = parseStamp(value, params, calZone);
        break;
      case "DTEND":
        ev.end = parseStamp(value, params, calZone);
        break;
      case "DURATION":
        ev.durationMs = parseDuration(value);
        break;
      case "RRULE": {
        const rule: Record<string, string> = {};
        for (const part of value.split(";")) {
          const eq = part.indexOf("=");
          if (eq > 0) rule[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
        }
        ev.rrule = rule;
        break;
      }
      case "EXDATE":
        for (const v of value.split(",")) {
          if (ev.exdates.size >= MAX_EXDATES) break;
          ev.exdates.add(stampUtc(parseStamp(v, params, calZone)));
        }
        break;
      case "RECURRENCE-ID":
        ev.recurrenceId = stampUtc(parseStamp(value, params, calZone));
        break;
      case "STATUS":
        ev.cancelled = value.trim().toUpperCase() === "CANCELLED";
        break;
    }
  }

  // Instances moved or cancelled individually (RECURRENCE-ID) replace their slot in the series.
  const overridden = new Set<string>();
  for (const r of raws) if (r.recurrenceId !== undefined) overridden.add(r.uid + "@" + r.recurrenceId);

  const events: IcsEvent[] = [];
  for (const r of raws) {
    if (!r.start || r.cancelled) continue;
    const start = stampUtc(r.start);
    const duration = r.end ? stampUtc(r.end) - start : r.durationMs ?? (r.start.allDay ? 86400000 : 0);
    const starts =
      r.rrule && r.recurrenceId === undefined
        ? expand(r.start, r.rrule, windowStart - Math.max(duration, 0), windowEnd)
        : [start];
    for (const s of starts) {
      if (r.rrule && r.recurrenceId === undefined) {
        if (r.exdates.has(s) || overridden.has(r.uid + "@" + s)) continue;
      }
      const e = s + Math.max(duration, 0);
      if (e < windowStart || s > windowEnd) continue;
      // Zero-length timed events still overlap "now" for their start minute.
      events.push({ uid: r.uid, title: r.title || "(untitled)", location: r.location, start: s, end: e, allDay: r.start.allDay });
    }
  }
  events.sort((a, b) => a.start - b.start || (a.allDay ? -1 : 1));
  return { name, color, events };
}

// ---------- recurrence ----------

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** Work limits: the Worker has ~10 ms of CPU per request on the free plan. */
const MAX_ITER = 1500; // periods stepped per recurring event
const MAX_EVALS = 3000; // candidate dates evaluated per recurring event
const MAX_VEVENTS = 5000;
const MAX_EXDATES = 500;

/** Occurrence start times (UTC ms) of a recurring event that begin before `windowEnd`. */
function expand(dtstart: Stamp, rule: Record<string, string>, windowStart: number, windowEnd: number): number[] {
  const freq = (rule.FREQ ?? "").toUpperCase();
  const interval = Math.max(1, +(rule.INTERVAL ?? 1));
  const count = rule.COUNT ? +rule.COUNT : Infinity;
  const until = rule.UNTIL ? stampUtc(parseStamp(rule.UNTIL, "", dtstart.zone)) : Infinity;
  // At most the 7 distinct weekdays, however long the BYDAY list is.
  const byDay = rule.BYDAY
    ? DAY_CODES.map((_, i) => i).filter((i) =>
        rule.BYDAY!.split(",").some((d) => DAY_CODES.indexOf(d.trim().slice(-2).toUpperCase()) === i),
      )
    : null;
  const w = dtstart.wall;
  const first = stampUtc(dtstart);
  const out: number[] = [];
  let n = 0;
  let evals = 0;

  /** Returns false once the series is exhausted (or the work budget is spent). */
  const emit = (y: number, mo: number, d: number): boolean => {
    if (++evals > MAX_EVALS) return false;
    const ms = wallToUtc({ y, mo, d, h: w.h, mi: w.mi, s: w.s }, dtstart.zone);
    if (ms < first) return true;
    if (ms > until || n >= count || ms > windowEnd) return false;
    n++;
    if (ms >= windowStart) out.push(ms);
    return true;
  };
  // Calendar arithmetic on plain dates via UTC to avoid local-zone surprises.
  const date = (y: number, mo: number, d: number) => new Date(Date.UTC(y, mo - 1, d));

  // Without COUNT, occurrences before the window don't matter: jump close to it.
  // (With COUNT every earlier occurrence must be counted, so step from the start.)
  let from = 0;
  if (!rule.COUNT && (freq === "DAILY" || freq === "WEEKLY")) {
    const period = (freq === "DAILY" ? 1 : 7) * interval * 86400000;
    from = Math.max(0, Math.floor((windowStart - first) / period) - 1);
  }

  for (let i = from; i < from + MAX_ITER; i++) {
    if (freq === "DAILY") {
      const t = date(w.y, w.mo, w.d + i * interval);
      if (!emit(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())) break;
    } else if (freq === "WEEKLY") {
      // Weeks start Monday (RFC default WKST=MO).
      const base = date(w.y, w.mo, w.d);
      const monday = date(w.y, w.mo, w.d - ((base.getUTCDay() + 6) % 7) + i * 7 * interval);
      const days = byDay ? byDay.slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)) : [base.getUTCDay()];
      let alive = true;
      for (const wd of days) {
        const t = date(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate() + ((wd + 6) % 7));
        if (!emit(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())) {
          alive = false;
          break;
        }
      }
      if (!alive) break;
    } else if (freq === "MONTHLY") {
      const t = date(w.y, w.mo + i * interval, 1);
      const dim = date(t.getUTCFullYear(), t.getUTCMonth() + 2, 0).getUTCDate();
      if (w.d <= dim && !emit(t.getUTCFullYear(), t.getUTCMonth() + 1, w.d)) break; // skip months without that day
    } else if (freq === "YEARLY") {
      const y = w.y + i * interval;
      if (!(w.mo === 2 && w.d === 29 && date(y, 2, 29).getUTCMonth() !== 1) && !emit(y, w.mo, w.d)) break;
    } else {
      out.push(first); // unsupported FREQ: show the first instance only
      break;
    }
  }
  return out;
}
