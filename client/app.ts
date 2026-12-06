import { api, dashKey, sendLog } from "./api";
import { startClock } from "./clock";
import { installDebug, log, report } from "./debug";
import { $, pad, text } from "./dom";
import { renderEvents, tickEvents } from "./events";
import { initMusic } from "./music";
import { initTodo, renderTodo } from "./todo";
import type { Snapshot } from "./types";
import { renderWeather } from "./weather";

const SNAPSHOT_MS = 30000;
const RETRY_MS = 30000;
const SHIFT_MS = 4 * 60000; // burn-in shift
const RELOAD_MS = 6 * 3600000; // self-heal

let snapshotTimer = 0;
let lastOk = 0;

function pollSnapshot(): void {
  clearTimeout(snapshotTimer);
  api<Snapshot>("/api/snapshot").then(
    (s) => {
      lastOk = Date.now();
      // Each widget renders independently: one bad payload must not blank the others.
      if (s.weather) safely("weather", () => renderWeather(s.weather!)); // else keep last good weather
      safely("todo", () => renderTodo(s.todo, s.status.todoist));
      safely("events", () => renderEvents(s.agenda, s.status.calendar));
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

function safely(name: string, fn: () => void): void {
  try {
    fn();
  } catch (e) {
    report(name + ": " + (e as Error).message);
  }
}

/** Header status: last successful sync; LEDs go red once data is 2x the poll interval old. */
function updateStatus(): void {
  const leds = $("leds");
  if (!lastOk) {
    text($("updated"), dashKey ? "connecting" : "no key");
    leds.className = "leds bad";
    return;
  }
  const d = new Date(lastOk);
  text($("updated"), "synced " + pad(d.getHours()) + ":" + pad(d.getMinutes()));
  leds.className = Date.now() - lastOk < 2 * SNAPSHOT_MS ? "leds ok" : "leds bad";
}

function burnInShift(): void {
  const x = Math.round(Math.random() * 6 - 3);
  const y = Math.round(Math.random() * 6 - 3);
  $("app").style.webkitTransform = "translate3d(" + x + "px," + y + "px,0)";
}

function start(): void {
  installDebug(sendLog);
  log("boot, key " + (dashKey ? "present" : "MISSING"));

  // Home-screen mode draws under iOS's status bar; leave room for it.
  if ((navigator as Navigator & { standalone?: boolean }).standalone) {
    document.documentElement.className += " standalone";
  }
  // A fixed single-screen dashboard: block iOS rubber-band scrolling entirely.
  document.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });

  startClock();
  $("np").className = "card grow np off";
  renderEvents(null, "loading");
  initTodo(pollSnapshot);
  initMusic();
  updateStatus();
  pollSnapshot();

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearTimeout(snapshotTimer);
    else pollSnapshot();
  });
  setInterval(burnInShift, SHIFT_MS);
  setInterval(updateStatus, 30000);
  setInterval(() => safely("events", tickEvents), 60000);
  setTimeout(() => window.location.reload(), RELOAD_MS);
}

try {
  start();
} catch (e) {
  report("boot: " + (e as Error).message);
}
