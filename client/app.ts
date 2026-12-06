import { api, dashKey, sendLog } from "./api";
import { startClock } from "./clock";
import { installDebug, log, report } from "./debug";
import { $, el, pad, text } from "./dom";
import { renderServices, type Service } from "./services";
import type { Snapshot } from "./types";
import { renderWeather } from "./weather";

const SNAPSHOT_MS = 60000;
const RETRY_MS = 30000;
const SHIFT_MS = 4 * 60000; // burn-in shift
const RELOAD_MS = 6 * 3600000; // self-heal

let snapshotTimer = 0;
let lastOk = 0;

function pollSnapshot(): void {
  clearTimeout(snapshotTimer);
  const started = Date.now();
  api<Snapshot>("/api/snapshot").then(
    (s) => {
      lastOk = Date.now();
      if (s.weather) renderWeather(s.weather); // otherwise keep the last good weather
      renderServices(services(s, lastOk - started));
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

function services(s: Snapshot | null, ms: number): Service[] {
  return [
    { name: "Worker", state: s ? "ok" : "off", detail: s ? ms + "ms" : "" },
    { name: "Weather", state: !s ? "off" : s.weather ? "ok" : "bad", detail: "open-meteo" },
    { name: "Spotify", state: "off", detail: "not set up" },
    { name: "Todoist", state: "off", detail: "not set up" },
  ];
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
  renderServices(services(null, 0));
  $("np").className = "card np off";
  $("todo-list").appendChild(el("div", "empty", "Todoist not connected"));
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
