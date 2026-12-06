import { api, dashKey, sendLog } from "./api";
import { startClock } from "./clock";
import { installDebug, log, report } from "./debug";
import { $, pad, text } from "./dom";
import { initMusic } from "./music";
import { renderServices, type Service } from "./services";
import { initTodo, renderTodo } from "./todo";
import type { NowPlaying, Snapshot } from "./types";
import { renderWeather } from "./weather";

const SNAPSHOT_MS = 30000;
const RETRY_MS = 30000;
const SHIFT_MS = 4 * 60000; // burn-in shift
const RELOAD_MS = 6 * 3600000; // self-heal

let snapshotTimer = 0;
let lastOk = 0;
let latency = 0;
let snapshot: Snapshot | null = null;
let music: { now: NowPlaying | null; error: boolean } = { now: null, error: false };

function pollSnapshot(): void {
  clearTimeout(snapshotTimer);
  const started = Date.now();
  api<Snapshot>("/api/snapshot").then(
    (s) => {
      lastOk = Date.now();
      latency = lastOk - started;
      snapshot = s;
      // Each widget renders independently: one bad payload must not blank the others.
      if (s.weather) safely("weather", () => renderWeather(s.weather!)); // else keep last good weather
      safely("todo", () => renderTodo(s.todo, s.status.todoist));
      safely("services", () => renderServices(services()));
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

function services(): Service[] {
  const s = snapshot;
  const n = music.now;
  const todo = s && s.todo;
  const spotify: Service =
    music.error ? { name: "Spotify", state: "bad", detail: "error" }
    : !n ? { name: "Spotify", state: "off", detail: "" }
    : n.state === "off" ? { name: "Spotify", state: "off", detail: "not set up" }
    : n.state === "login" ? { name: "Spotify", state: "bad", detail: "needs login" }
    : { name: "Spotify", state: "ok", detail: n.playing ? "playing" : "idle" };
  return [
    { name: "Worker", state: s ? "ok" : "off", detail: s ? latency + "ms" : "" },
    { name: "Weather", state: !s ? "off" : s.status.weather === "ok" ? "ok" : "bad", detail: "open-meteo" },
    spotify,
    {
      name: "Todoist",
      state: !s ? "off" : s.status.todoist === "ok" ? "ok" : s.status.todoist === "off" ? "off" : "bad",
      detail: !s ? "" : s.status.todoist === "off" ? "not set up" : todo ? todo.tasks.length + " tasks" : "error",
    },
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
  renderServices(services());
  $("np").className = "card grow np off";
  initTodo(pollSnapshot);
  initMusic((now, error) => {
    music = { now, error };
    renderServices(services());
  });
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
