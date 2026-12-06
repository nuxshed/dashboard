import { dayKey, setEventDays } from "./clock";
import { $, changed, clear, el, MONTHS, pad, text } from "./dom";
import type { Agenda, CalendarEvent } from "./types";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
let agenda: Agenda | null = null;
let state = "off";

/** Agenda: today's remaining events, then the coming days. Re-render each minute. */
export function renderEvents(next: Agenda | null, nextState: string): void {
  if (next) {
    agenda = next;
    markDays(next);
  }
  state = nextState;
  draw();
}

/** Every local day touched by an event (multi-day events mark each day). */
function markDays(a: Agenda): void {
  const days: Record<string, boolean> = {};
  for (const e of a.events) {
    const last = Math.max(e.start, e.end - 1);
    for (let t = dayStart(e.start); t <= last; t += 86400000) days[dayKey(new Date(t + 3600000))] = true;
  }
  setEventDays(days);
}

export function tickEvents(): void {
  draw();
}

function draw(): void {
  const box = $("events");
  const now = Date.now();
  const minute = Math.floor(now / 60000);

  if (!agenda) {
    text($("ev-meta"), "");
    if (changed(box, "empty-" + state)) {
      clear(box);
      box.appendChild(el("div", "empty", state === "off" ? "No calendars connected" : "Calendars unavailable"));
    }
    return;
  }

  const startOfToday = dayStart(now);
  const visible = agenda.events.filter((e) => e.end > now || (e.allDay && e.end > startOfToday));
  const today = visible.filter((e) => e.start < startOfToday + 86400000);
  text($("ev-meta"), today.length ? today.length + " today" : "");

  const key = minute + "|" + visible.length + "|" + (visible[0] ? visible[0].start : 0) + "|" + agenda.events.length;
  if (!changed(box, key)) return;
  clear(box);

  if (!visible.length) {
    box.appendChild(el("div", "empty", "Nothing coming up"));
    return;
  }

  let day = -1;
  for (const e of visible) {
    const d = Math.max(dayStart(e.start), startOfToday); // multi-day/all-day events in progress list under today
    if (d !== day) {
      day = d;
      box.appendChild(el("div", "ev-day", dayLabel(d, startOfToday)));
    }
    box.appendChild(row(e, now));
  }
  trimOverflow(box);
}

function row(e: CalendarEvent, now: number): HTMLElement {
  const cal = agenda!.calendars[e.cal];
  const live = !e.allDay && e.start <= now && e.end > now;
  const r = el("div", "ev" + (live ? " live" : ""));
  const bar = el("i", "ev-bar");
  bar.style.background = cal ? cal.color : "#5a5a5a";
  r.appendChild(bar);
  const time = el("span", "ev-time", e.allDay ? "all" : live ? "now" : hm(e.start));
  if (e.allDay) {
    time.appendChild(document.createElement("br"));
    time.appendChild(document.createTextNode("day"));
  }
  r.appendChild(time);
  const main = el("div", "ev-main");
  main.appendChild(el("div", "ev-title", e.title));
  const meta: string[] = [];
  if (!e.allDay) meta.push(live ? "until " + hm(e.end) : hm(e.start) + "–" + hm(e.end));
  else if (e.end - e.start > 86400000) meta.push("until " + shortDate(e.end - 1));
  if (e.location) meta.push(e.location);
  else if (cal) meta.push(cal.name);
  main.appendChild(el("div", "ev-meta", meta.join("  ")));
  r.appendChild(main);
  return r;
}

/** Drop rows that would be cut off at the bottom, and any day header left dangling. */
function trimOverflow(box: HTMLElement): void {
  const limit = box.getBoundingClientRect().bottom - 12;
  let last = box.lastElementChild as HTMLElement | null;
  while (last && last.getBoundingClientRect().bottom > limit && box.children.length > 2) {
    box.removeChild(last);
    last = box.lastElementChild as HTMLElement | null;
  }
  if (last && last.className === "ev-day") box.removeChild(last);
}

function dayStart(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function dayLabel(d: number, today: number): string {
  const diff = Math.round((d - today) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  const date = new Date(d);
  return DOW[date.getDay()] + " " + date.getDate() + " " + MONTHS[date.getMonth()]!.slice(0, 3);
}

function shortDate(ms: number): string {
  const d = new Date(ms);
  return MONTHS[d.getMonth()]!.slice(0, 3) + " " + d.getDate();
}

function hm(ms: number): string {
  const d = new Date(ms);
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
}
