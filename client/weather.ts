import { $, changed, clear, el, text } from "./dom";
import type { Weather } from "./types";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function renderWeather(w: Weather): void {
  text($("w-cond"), w.condition);
  text($("w-feels"), w.temp + "°C, feels like " + w.feelsLike + "°");
  text($("w-loc"), w.location);
  renderChart(w);
  renderForecast(w);
}

/**
 * Glance-style day chart: 12 two-hour columns across today, daylight hours on a
 * soft band, the current column highlighted with its temperature on top.
 */
function renderChart(w: Weather): void {
  const now = Math.floor(new Date().getHours() / 2);
  const cols: number[] = [];
  for (let i = 0; i < 12; i++) cols.push(Math.round(((w.today[i * 2] || 0) + (w.today[i * 2 + 1] || 0)) / 2));

  const rise = hour(w.sunrise) / 2;
  const set = hour(w.sunset) / 2;
  const bars = $("chart-bars");
  if (!changed(bars, cols.join(",") + "|" + now + "|" + w.temp)) return;

  const band = $("chart-day");
  band.style.left = (rise / 12) * 100 + "%";
  band.style.width = ((set - rise) / 12) * 100 + "%";

  const lo = Math.min.apply(null, cols);
  const hi = Math.max.apply(null, cols);
  const span = Math.max(hi - lo, 1);
  clear(bars);
  cols.forEach((t, i) => {
    const day = i + 0.5 >= rise && i + 0.5 <= set;
    const col = el("span", i === now ? "now" : day ? "d" : "");
    const bar = el("i");
    const h = 24 + Math.round(((t - lo) / span) * 48); // px, leaves room for the label
    bar.style.height = h + "px";
    col.appendChild(bar);
    if (i === now) {
      const label = el("b", "", w.temp + "°");
      label.style.bottom = h + 4 + "px";
      col.appendChild(label);
    }
    bars.appendChild(col);
  });
}

function renderForecast(w: Weather): void {
  const box = $("forecast");
  if (!changed(box, w.daily.map((d) => d.date + d.low + d.high).join("|") + w.sunrise + w.sunset)) return;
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

  const sun = el("div", "fc-sun");
  sun.appendChild(el("span", "", "Sunrise " + w.sunrise));
  sun.appendChild(el("span", "", "Sunset " + w.sunset));
  box.appendChild(sun);
}

const hour = (hhmm: string) => Number(hhmm.slice(0, 2)) + Number(hhmm.slice(3, 5)) / 60;
