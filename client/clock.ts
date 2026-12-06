import { $, clear, DAYS, el, MONTHS, pad, text } from "./dom";

let calendarDay = "";

/** One timer, aligned to the minute boundary. */
export function startClock(): void {
  const d = new Date();
  const hm = pad(d.getHours()) + pad(d.getMinutes());
  text($("h1"), hm.charAt(0));
  text($("h2"), hm.charAt(1));
  text($("m1"), hm.charAt(2));
  text($("m2"), hm.charAt(3));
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
    const cell = el("span", d.getMonth() !== m ? "o" : d.getDate() === today.getDate() ? "t" : "");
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
