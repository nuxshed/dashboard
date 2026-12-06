import { $, changed, clear, el, text } from "./dom";
import type { Weather } from "./types";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function renderWeather(w: Weather): void {
  text($("w-temp"), w.temp + "°");
  text($("w-cond"), w.condition);
  text($("w-feels"), "Feels like " + w.feelsLike + "°");
  text($("w-loc"), w.location);
  renderHours(w);
  renderForecast(w);
}

/** Now plus the next five hours: time on top, temperature below. */
function renderHours(w: Weather): void {
  const box = $("w-hours");
  if (!changed(box, w.hourly.map((h) => h.time + h.temp).join("|"))) return;
  clear(box);
  w.hourly.forEach((h, i) => {
    const cell = el("span", "", i === 0 ? "Now" : h.time);
    cell.appendChild(el("b", "", h.temp + "°"));
    box.appendChild(cell);
  });
}

function renderForecast(w: Weather): void {
  const box = $("forecast");
  if (!changed(box, w.daily.map((d) => d.date + d.low + d.high).join("|"))) return;
  clear(box);

  let lo = Infinity;
  let hi = -Infinity;
  for (const d of w.daily) {
    lo = Math.min(lo, d.low);
    hi = Math.max(hi, d.high);
  }
  const span = Math.max(hi - lo, 1);
  w.daily.forEach((d, i) => {
    const row = el("div", "fc");
    const ymd = d.date.split("-"); // no destructuring: Safari 12 has a bug esbuild can't lower
    const date = new Date(Number(ymd[0]), Number(ymd[1]) - 1, Number(ymd[2]));
    row.appendChild(el("span", "fc-day", i === 0 ? "Today" : DOW[date.getDay()]));
    row.appendChild(el("span", "fc-lo", d.low + "°"));
    const range = el("span", "fc-range");
    const fill = el("i");
    fill.style.left = ((d.low - lo) / span) * 100 + "%";
    fill.style.right = ((hi - d.high) / span) * 100 + "%";
    range.appendChild(fill);
    row.appendChild(range);
    row.appendChild(el("span", "fc-hi", d.high + "°"));
    box.appendChild(row);
  });
}
