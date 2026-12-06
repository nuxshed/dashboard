import { cached } from "./cache";
import { config } from "./config";
import { parseIcs } from "./ics";

export interface CalendarEvent {
  title: string;
  location: string;
  /** UTC ms. */
  start: number;
  end: number;
  allDay: boolean;
  /** Index into `calendars`. */
  cal: number;
}

export interface Agenda {
  calendars: { name: string; color: string }[];
  events: CalendarEvent[];
  /** Calendars that failed to load this round. */
  failed: number;
}

/** Personal calendars are tens of KB; refuse anything past this. */
const MAX_FEED_BYTES = 2 * 1024 * 1024;

/** Read a response body as text, aborting once it passes `limit` bytes. */
export async function readLimited(res: Response, limit: number): Promise<string> {
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > limit) throw new Error("calendar too large");
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error("calendar too large");
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

const FALLBACK_COLORS = ["#5b8def", "#a3d65c", "#e9a23b", "#e8705f", "#b48cf2", "#4fc1c9"];

/** ICS_URLS secret: one URL per line (or comma separated). webcal:// is accepted. */
export function parseUrls(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/[\n,]+/)
    .map((u) => u.trim().replace(/^webcal:\/\//i, "https://"))
    .filter((u) => /^https:\/\//i.test(u));
}

export function getAgenda(rawUrls: string): Promise<Agenda> {
  return cached("agenda-v1", config.ttl.calendar, async () => {
    const urls = parseUrls(rawUrls);
    const now = Date.now();
    // Window: from the start of today (local) so today's earlier events can show as done.
    const windowStart = now - 24 * 3600000;
    const windowEnd = now + config.calendarDays * 86400000;

    const results = await Promise.allSettled(
      urls.map(async (url) => {
        const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { accept: "text/calendar" } });
        if (!res.ok) throw new Error(`calendar responded ${res.status}`);
        const text = await readLimited(res, MAX_FEED_BYTES);
        if (!text.includes("BEGIN:VCALENDAR")) throw new Error("not an iCalendar file");
        return parseIcs(text, config.timezone, windowStart, windowEnd);
      }),
    );

    const calendars: Agenda["calendars"] = [];
    const events: CalendarEvent[] = [];
    let failed = 0;
    results.forEach((r, i) => {
      if (r.status === "rejected") {
        failed++;
        console.error("calendar", i, String(r.reason));
        return;
      }
      const cal = calendars.length;
      calendars.push({ name: r.value.name || "Calendar " + (i + 1), color: r.value.color ?? FALLBACK_COLORS[i % FALLBACK_COLORS.length]! });
      for (const e of r.value.events) events.push({ title: e.title, location: e.location, start: e.start, end: e.end, allDay: e.allDay, cal });
    });
    events.sort((a, b) => a.start - b.start || (a.allDay === b.allDay ? 0 : a.allDay ? -1 : 1));
    return { calendars, events: events.slice(0, config.calendarMax), failed };
  });
}
