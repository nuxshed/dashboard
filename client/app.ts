import { api, dashKey, sendLog } from "./api";
import { installDebug, log, report } from "./debug";
import type { Snapshot, Weather } from "./types";

const SNAPSHOT_MS = 60000;
const RETRY_MS = 30000;
const SHIFT_MS = 4 * 60000; // burn-in shift
const RELOAD_MS = 6 * 3600000; // self-heal

const $ = (id: string) => document.getElementById(id)!;

/** Set text only when it changed: no layout work for identical values. */
function text(el: HTMLElement, value: string): void {
  if (el.textContent !== value) el.textContent = value;
}

function el(tag: string, cls?: string, content?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (content !== undefined) e.textContent = content;
  return e;
}

function clear(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

const pad = (n: number) => (n < 10 ? "0" : "") + n;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// ---------- clock + calendar: one timer aligned to the minute boundary ----------
let calendarDay = "";

function tick(): void {
  const d = new Date();
  text($("time"), pad(d.getHours()) + ":" + pad(d.getMinutes()));
  text($("date"), d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear());
  text($("weekday"), DAYS[d.getDay()]!);

  const day = d.toDateString();
  if (day !== calendarDay) {
    calendarDay = day;
    renderCalendar(d);
  }
  setTimeout(tick, 60000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50);
}

/** Month grid, weeks starting Monday, always 6 rows so the card never changes height. */
function renderCalendar(today: Date): void {
  const y = today.getFullYear();
  const m = today.getMonth();
  text($("cal-month"), MONTHS[m] + " " + y);
  text($("cal-week"), "W" + pad(isoWeek(today)));

  const cal = $("cal");
  clear(cal);
  const frag = document.createDocumentFragment();

  const first = new Date(y, m, 1);
  const offset = (first.getDay() + 6) % 7;
  for (let i = 0; i < 42; i++) {
    const d = new Date(y, m, 1 - offset + i);
    const cls = d.getMonth() !== m ? "o" : d.getDate() === today.getDate() ? "t" : "";
    frag.appendChild(el("span", cls, String(d.getDate())));
  }
  cal.appendChild(frag);
}

/** ISO-8601 week: the week containing this date's Thursday, counted from Jan 1 of that Thursday's year. */
function isoWeek(d: Date): number {
  const thu = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const jan1 = new Date(thu.getFullYear(), 0, 1);
  return Math.ceil((Math.round((thu.getTime() - jan1.getTime()) / 86400000) + 1) / 7);
}

// ---------- weather ----------
function renderWeather(w: Weather): void {
  text($("w-cond"), w.condition);
  text($("w-feels"), w.temp + "°C · feels like " + w.feelsLike + "°");
  text($("w-loc"), w.location + " · ↑" + w.sunrise + " ↓" + w.sunset);

  const chart = $("chart");
  const key = w.hourly.map((h) => h.time + h.temp).join("|");
  if (chart.getAttribute("data-k") === key) return;
  chart.setAttribute("data-k", key);
  clear(chart);

  let lo = Infinity;
  let hi = -Infinity;
  for (const h of w.hourly) {
    lo = Math.min(lo, h.temp);
    hi = Math.max(hi, h.temp);
  }
  const span = Math.max(hi - lo, 1);
  let labelledMax = false;
  w.hourly.forEach((h, i) => {
    const bar = el("i", "bar-c" + (i === 0 ? " now" : ""));
    bar.style.height = Math.round(16 + ((h.temp - lo) / span) * 56) + "px";
    if (i === 0 || (h.temp === hi && !labelledMax)) {
      if (h.temp === hi) labelledMax = true;
      bar.appendChild(el("b", "", h.temp + "°"));
    }
    chart.appendChild(bar);
  });

  const axis = $("chart-axis");
  clear(axis);
  const n = w.hourly.length;
  for (const i of [0, Math.floor((n - 1) / 2), n - 1]) {
    const h = w.hourly[i];
    if (h) axis.appendChild(el("span", "", i === 0 ? "now" : h.time));
  }
}

// ---------- services ----------
interface Service {
  name: string;
  state: "ok" | "bad" | "off";
  detail: string;
}

function renderServices(list: Service[]): void {
  const box = $("services");
  const key = list.map((s) => s.name + s.state + s.detail).join("|");
  if (box.getAttribute("data-k") === key) return;
  box.setAttribute("data-k", key);
  clear(box);
  for (const s of list) {
    const row = el("div", "svc " + s.state);
    row.appendChild(el("span", "", s.name));
    row.appendChild(el("em", "", s.detail));
    row.appendChild(el("i"));
    box.appendChild(row);
  }
}

// ---------- snapshot polling ----------
let snapshotTimer = 0;
let lastOk = 0;

function pollSnapshot(): void {
  clearTimeout(snapshotTimer);
  const started = Date.now();
  api<Snapshot>("/api/snapshot").then(
    (s) => {
      lastOk = Date.now();
      if (s.weather) renderWeather(s.weather); // otherwise keep the last good weather
      renderServices([
        { name: "Worker", state: "ok", detail: lastOk - started + "ms" },
        { name: "Weather", state: s.weather ? "ok" : "bad", detail: s.weather ? "open-meteo" : "error" },
        { name: "Spotify", state: "off", detail: "not set up" },
        { name: "Todoist", state: "off", detail: "not set up" },
      ]);
      updateStatus();
      snapshotTimer = window.setTimeout(pollSnapshot, SNAPSHOT_MS);
    },
    (err: Error) => {
      log("snapshot: " + err.message);
      updateStatus();
      snapshotTimer = window.setTimeout(pollSnapshot, RETRY_MS);
    },
  );
}

/** Header status: last successful sync, LED goes red once data is 2x the poll interval old. */
function updateStatus(): void {
  const led = $("led");
  if (!lastOk) {
    text($("updated"), dashKey ? "connecting…" : "no key");
    led.className = "led bad";
    return;
  }
  const d = new Date(lastOk);
  text($("updated"), "synced " + pad(d.getHours()) + ":" + pad(d.getMinutes()));
  led.className = Date.now() - lastOk < 2 * SNAPSHOT_MS ? "led ok" : "led bad";
}

// ---------- lifecycle ----------
function burnInShift(): void {
  const x = Math.round(Math.random() * 6 - 3);
  const y = Math.round(Math.random() * 6 - 3);
  $("app").style.webkitTransform = "translate3d(" + x + "px," + y + "px,0)";
}

function start(): void {
  installDebug(sendLog);

  // Home-screen mode with a black-translucent status bar draws the page underneath
  // iOS's clock/wifi/battery strip. It can't be hidden, so leave room for it.
  if ((navigator as Navigator & { standalone?: boolean }).standalone) {
    document.documentElement.className += " standalone";
  }
  log("boot, key " + (dashKey ? "present" : "MISSING"));

  // A fixed, single-screen dashboard: block iOS rubber-band scrolling entirely.
  document.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });

  tick();
  renderServices([
    { name: "Worker", state: "off", detail: "…" },
    { name: "Weather", state: "off", detail: "…" },
    { name: "Spotify", state: "off", detail: "not set up" },
    { name: "Todoist", state: "off", detail: "not set up" },
  ]);
  updateStatus();
  pollSnapshot();

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearTimeout(snapshotTimer);
    else pollSnapshot();
  });
  setInterval(burnInShift, SHIFT_MS);
  setInterval(updateStatus, 30000);
  setTimeout(() => window.location.reload(), RELOAD_MS);
}

try {
  start();
} catch (e) {
  report("boot: " + (e as Error).message);
}
