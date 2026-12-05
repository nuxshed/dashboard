import { api, dashKey, sendLog } from "./api";
import { installDebug, log, report } from "./debug";
import { createPager } from "./pager";
import type { Snapshot } from "./types";

const SNAPSHOT_MS = 60000;
const RETRY_MS = 30000;
const SHIFT_MS = 4 * 60000; // burn-in shift
const RELOAD_MS = 6 * 3600000; // self-heal

const $ = (id: string) => document.getElementById(id)!;

/** Set text only when it changed: no layout work for identical values. */
function text(el: HTMLElement, value: string): void {
  if (el.textContent !== value) el.textContent = value;
}

// ---------- clock: one timer aligned to the minute boundary ----------
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => (n < 10 ? "0" : "") + n;

function tickClock(): void {
  const d = new Date();
  text($("time"), pad(d.getHours()) + ":" + pad(d.getMinutes()));
  text($("date"), DAYS[d.getDay()] + ", " + d.getDate() + " " + MONTHS[d.getMonth()]);
  setTimeout(tickClock, 60000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50);
}

// ---------- snapshot ----------
let snapshotTimer = 0;
let lastOk = 0;

function renderSnapshot(s: Snapshot): void {
  const w = s.weather;
  if (!w) return; // keep last good weather on screen
  text($("w-temp"), w.temp + "°");
  text($("w-cond"), w.condition);
  text($("w-range"), "H " + w.high + "°  L " + w.low + "°");

  const hourly = $("hourly");
  const key = w.hourly.map((h) => h.time + h.temp).join("|");
  if (hourly.getAttribute("data-k") === key) return;
  hourly.setAttribute("data-k", key);
  while (hourly.firstChild) hourly.removeChild(hourly.firstChild);
  for (const h of w.hourly) {
    const cell = document.createElement("div");
    cell.className = "hour";
    cell.appendChild(document.createTextNode(h.time.slice(0, 2)));
    const b = document.createElement("b");
    b.textContent = h.temp + "°";
    cell.appendChild(b);
    hourly.appendChild(cell);
  }
}

function pollSnapshot(): void {
  clearTimeout(snapshotTimer);
  api<Snapshot>("/api/snapshot").then(
    (s) => {
      lastOk = Date.now();
      renderSnapshot(s);
      updateStale();
      snapshotTimer = window.setTimeout(pollSnapshot, SNAPSHOT_MS);
    },
    (err: Error) => {
      log("snapshot: " + err.message);
      updateStale();
      snapshotTimer = window.setTimeout(pollSnapshot, RETRY_MS);
    },
  );
}

function updateStale(): void {
  $("stale").hidden = lastOk > 0 && Date.now() - lastOk < 2 * SNAPSHOT_MS;
}

// ---------- lifecycle ----------
function onVisibility(): void {
  if (document.hidden) {
    clearTimeout(snapshotTimer);
  } else {
    pollSnapshot();
  }
}

function burnInShift(): void {
  const x = Math.round(Math.random() * 8 - 4);
  const y = Math.round(Math.random() * 8 - 4);
  $("shift").style.webkitTransform = "translate3d(" + x + "px," + y + "px,0)";
}

function start(): void {
  installDebug(sendLog);
  log("boot, key " + (dashKey ? "present" : "MISSING"));

  createPager($("track"), $("dots"), (i) => log("page " + i));
  tickClock();
  pollSnapshot();

  document.addEventListener("visibilitychange", onVisibility);
  setInterval(burnInShift, SHIFT_MS);
  setInterval(updateStale, 30000);
  setTimeout(() => window.location.reload(), RELOAD_MS);
}

try {
  start();
} catch (e) {
  report("boot: " + (e as Error).message);
}
