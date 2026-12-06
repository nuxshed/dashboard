import { api, ApiError } from "./api";
import { log } from "./debug";
import { $, closestWith, onTap, text } from "./dom";
import type { NowPlaying } from "./types";

// Spotify has no push, so poll briskly while a track is loaded. Worst case
// (playing all day) is ~43k requests/day, inside the Workers free tier.
const PLAYING_MS = 2000;
const PAUSED_MS = 3000;
const OFF_MS = 30000;
const ERROR_MS = 15000;
/** After a tap, polls at +0.6 s, +1.5 s, +3 s catch Spotify as soon as it updates. */
const BURST = [600, 900, 1500];
/** How long a reading that contradicts an optimistic change is treated as stale. */
const HOLD_MS = 3000;
const RESUME_HOLD_MS = 6000; // waking an inactive device takes longer
const CARD = "card grow np";

let now: NowPlaying | null = null;
let receivedAt = 0;
let timer = 0;
let endTimer = 0;
let ticker = 0;
let artUrl = "";
let preloaded = "";
let burst: number[] = [];
let seq = 0;
let applied = 0;
let hold: { until: number; ok: (n: NowPlaying) => boolean } | null = null;

/** Now Playing: poll, interpolate progress locally, and update optimistically on taps. */
export function initMusic(): void {
  onTap($("np-controls"), (target) => {
    const btn = closestWith(target, "data-action", $("np-controls"));
    if (btn) act(btn.getAttribute("data-action")!);
  });
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : poll()));
  poll();
}

function stop(): void {
  clearTimeout(timer);
  clearTimeout(endTimer);
  stopTicker();
}

function poll(): void {
  clearTimeout(timer);
  const id = ++seq;
  api<NowPlaying>("/api/now").then(
    (n) => {
      if (id < applied) return; // a newer reading already landed
      applied = id;
      if (hold && Date.now() < hold.until && !hold.ok(n)) {
        // Spotify hasn't caught up with the tap yet; keep the optimistic state.
      } else {
        hold = null;
        render(n);
      }
      schedule();
    },
    (err: Error) => {
      log("now: " + err.message);
      if (id !== seq) return;
      clearTimeout(timer);
      timer = window.setTimeout(poll, ERROR_MS);
    },
  );
}

function schedule(): void {
  clearTimeout(timer);
  const wait = burst.length
    ? burst.shift()!
    : !now || now.state !== "ok"
      ? OFF_MS
      : now.playing
        ? PLAYING_MS
        : PAUSED_MS;
  timer = window.setTimeout(poll, wait);
}

function render(n: NowPlaying): void {
  const prevId = now && now.track ? now.track.id : "";
  now = n;
  receivedAt = Date.now();
  const card = $("np");
  const t = n.track;

  card.className = CARD + (n.state !== "ok" ? " off" : n.playing ? " playing" : " paused");
  text($("np-device"), n.device ? n.device.name : "");

  if (!t) {
    text($("np-title"), n.state === "off" ? "Spotify not set up" : n.state === "login" ? "Spotify not connected" : "Not playing");
    text($("np-artist"), n.state === "login" ? "Open /auth/spotify/login on a laptop" : "Spotify");
    setArt("");
    setProgress(0, 0, false);
    stopTicker();
    clearTimeout(endTimer);
    return;
  }

  text($("np-title"), t.title);
  text($("np-artist"), t.artist);
  setArt(t.art || "");
  preload(n.next && n.next.art);

  // Jump (no transition) on track change; glide otherwise.
  setProgress(n.progressMs, t.durationMs, t.id === prevId);
  if (n.playing) startTicker();
  else stopTicker();
  armEnd();
}

function position(): number {
  if (!now || !now.track) return 0;
  return Math.min(now.progressMs + (now.playing ? Date.now() - receivedAt : 0), now.track.durationMs);
}

function startTicker(): void {
  if (ticker) return;
  ticker = window.setInterval(() => {
    if (now && now.track && now.playing) setProgress(position(), now.track.durationMs, true);
  }, 1000);
}

function stopTicker(): void {
  clearInterval(ticker);
  ticker = 0;
}

/** Wake exactly when the track should end instead of waiting for the next poll. */
function armEnd(): void {
  clearTimeout(endTimer);
  if (!now || !now.track || !now.playing) return;
  endTimer = window.setTimeout(() => {
    if (!now || !now.playing) return;
    advance();
    pollSoon();
  }, now.track.durationMs - position() + 300);
}

/** Show the queued track straight away; the next readings confirm or correct it. */
function advance(): void {
  if (!now || !now.track || !now.next) return;
  const old = now.track.id;
  render({
    state: "ok",
    playing: true,
    active: true,
    progressMs: 0,
    at: Date.now(),
    track: now.next,
    next: null,
    device: now.device,
  });
  hold = { until: Date.now() + HOLD_MS, ok: (n) => !n.track || n.track.id !== old };
}

function pollSoon(): void {
  burst = BURST.slice(1);
  clearTimeout(timer);
  timer = window.setTimeout(poll, BURST[0]);
}

function preload(url: string | null): void {
  if (!url || url === preloaded) return;
  preloaded = url;
  new Image().src = url;
}

function setProgress(pos: number, dur: number, glide: boolean): void {
  const bar = $("np-bar");
  const s = "scaleX(" + (dur ? Math.min(pos / dur, 1) : 0).toFixed(4) + ")";
  bar.style.webkitTransition = bar.style.transition = glide ? "" : "none";
  bar.style.webkitTransform = bar.style.transform = s;
  text($("np-pos"), fmt(pos));
  text($("np-dur"), fmt(dur));
}

/** Crossfade: load the new art off-DOM, then fade it in over the old one and drop the old. */
function setArt(url: string): void {
  if (url === artUrl) return;
  artUrl = url;
  const box = $("np-art");
  const old = box.getElementsByTagName("img");
  if (!url) {
    while (old.length) box.removeChild(old[0]!);
    box.className = "np-art";
    return;
  }
  const img = new Image();
  img.style.opacity = "0";
  img.onload = () => {
    if (artUrl !== url) return;
    box.insertBefore(img, box.lastElementChild); // keep the paused overlay on top
    box.className = "np-art has-art";
    img.offsetWidth; // force a style flush so the transition runs
    img.style.opacity = "1";
    setTimeout(() => {
      const imgs = box.getElementsByTagName("img");
      while (imgs.length > 1) box.removeChild(imgs[0]!);
    }, 450);
  };
  img.src = url;
}

function act(action: string): void {
  if (!now || now.state !== "ok" || !now.track) return;
  const dur = now.track.durationMs;
  if (action === "toggle") {
    action = now.playing ? "pause" : "play";
    const wake = !now.playing && !now.active;
    // Optimistic: flip the icon and freeze/resume progress immediately.
    now.progressMs = position();
    receivedAt = Date.now();
    now.playing = !now.playing;
    $("np").className = CARD + (now.playing ? " playing" : " paused");
    if (now.playing) startTicker();
    else stopTicker();
    armEnd();
    const want = now.playing;
    hold = { until: Date.now() + (wake ? RESUME_HOLD_MS : HOLD_MS), ok: (n) => n.playing === want };
  } else if (action === "next") {
    advance();
  } else if (action === "previous" && position() > 3000) {
    // Spotify restarts the track when more than ~3 s in.
    now.progressMs = 0;
    receivedAt = Date.now();
    setProgress(0, dur, false);
    armEnd();
  }
  api("/api/player/" + action, { method: "POST" }).then(pollSoon, (err: Error) => {
    log(action + ": " + err.message);
    hold = null;
    if (err instanceof ApiError && err.status === 409) text($("np-artist"), "Open Spotify on a device");
    clearTimeout(timer);
    timer = window.setTimeout(poll, 2500); // resync to the truth, after the hint is readable
  });
}

function fmt(ms: number): string {
  const s = Math.floor(ms / 1000);
  const r = s % 60;
  return Math.floor(s / 60) + ":" + (r < 10 ? "0" : "") + r;
}
