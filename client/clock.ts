import { $, clear, DAYS, el, MONTHS, pad, text } from "./dom";

let calendarDay = "";
let eventDays: Record<string, boolean> = {};

const dayKey = (d: Date) => d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();

/** Mark days that have calendar events with a dot under the date. */
export function setEventDays(days: Record<string, boolean>): void {
  eventDays = days;
  const cells = $("cal").children;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i] as HTMLElement;
    const base = cell.className.replace(/ ?\be\b/, "");
    cell.className = eventDays[cell.getAttribute("data-day")!] ? (base ? base + " e" : "e") : base;
  }
}

export { dayKey };

/** One timer, aligned to the minute boundary. */
export function startClock(): void {
  const d = new Date();
  text($("hh"), pad(d.getHours()));
  text($("mm"), pad(d.getMinutes()));
  text($("weekday"), DAYS[d.getDay()]!);
  text($("date"), d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear());

  const day = d.toDateString();
  if (day !== calendarDay) {
    calendarDay = day;
    renderCalendar(d);
  }
  setTimeout(startClock, 60000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50);
}

/** Month grid, Sunday first, always 6 rows so the card never changes height. */
function renderCalendar(today: Date): void {
  const y = today.getFullYear();
  const m = today.getMonth();
  text($("cal-month"), MONTHS[m] + " " + y);
  text($("cal-week"), "Week " + isoWeek(today));

  const cal = $("cal");
  clear(cal);
  const frag = document.createDocumentFragment();
  const offset = new Date(y, m, 1).getDay();
  for (let i = 0; i < 42; i++) {
    const d = new Date(y, m, 1 - offset + i);
    const cls = d.getMonth() !== m ? "o" : d.getDate() === today.getDate() ? "t" : "";
    const cell = el("span", cls + (eventDays[dayKey(d)] ? (cls ? " e" : "e") : ""));
    cell.setAttribute("data-day", dayKey(d));
    cell.appendChild(el("b", "", String(d.getDate())));
    frag.appendChild(cell);
  }
  cal.appendChild(frag);
}

/** ISO-8601 week: the week containing this date's Thursday. */
function isoWeek(d: Date): number {
  const thu = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const jan1 = new Date(thu.getFullYear(), 0, 1);
  return Math.ceil((Math.round((thu.getTime() - jan1.getTime()) / 86400000) + 1) / 7);
}
