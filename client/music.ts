import { api } from "./api";
import { log } from "./debug";
import { $, closestWith, onTap, text } from "./dom";
import type { NowPlaying } from "./types";

const PLAYING_MS = 3000;
const IDLE_MS = 15000;
const ERROR_MS = 30000;
const CARD = "card grow np";

let now: NowPlaying | null = null;
let receivedAt = 0;
let timer = 0;
let ticker = 0;
let artUrl = "";
let lastOk = 0;
let onStatus: (n: NowPlaying | null, error: boolean) => void = () => {};

/** Now Playing: poll fast while playing, slow otherwise; progress interpolated locally. */
export function initMusic(status: (n: NowPlaying | null, error: boolean) => void): void {
  onStatus = status;
  onTap($("np-controls"), (target) => {
    const btn = closestWith(target, "data-action", $("np-controls"));
    if (btn) act(btn.getAttribute("data-action")!);
  });
  onTap($("np-like"), () => act("like"));
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : poll()));
  poll();
}

export const musicLastOk = () => lastOk;

function stop(): void {
  clearTimeout(timer);
  clearInterval(ticker);
  ticker = 0;
}

function poll(): void {
  clearTimeout(timer);
  api<NowPlaying>("/api/now").then(
    (n) => {
      lastOk = Date.now();
      render(n);
      onStatus(n, false);
      timer = window.setTimeout(poll, n.playing ? PLAYING_MS : IDLE_MS);
    },
    (err: Error) => {
      log("now: " + err.message);
      onStatus(now, true);
      timer = window.setTimeout(poll, ERROR_MS);
    },
  );
}

function render(n: NowPlaying): void {
  const prevId = now && now.track ? now.track.id : "";
  now = n;
  receivedAt = Date.now();
  const card = $("np");
  const t = n.track;

  card.className = CARD + (n.playing ? " playing" : "") + (n.state === "ok" ? "" : " off");
  text($("np-device"), n.device ? n.device.name : "");

  if (!t) {
    text($("np-title"), n.state === "off" ? "Spotify not set up" : n.state === "login" ? "Spotify not connected" : "Not playing");
    text($("np-artist"), n.state === "login" ? "Open /auth/spotify/login on a laptop" : "Spotify");
    setArt("");
    setProgress(0, 0, false);
    stopTicker();
    return;
  }

  text($("np-title"), t.title);
  text($("np-artist"), t.artist);
  setArt(t.art || "");
  $("np-like").className = "np-like" + (t.liked ? " on" : "") + (t.liked === null ? " unknown" : "");

  // Jump (no transition) on track change or seek; glide otherwise.
  const jump = t.id !== prevId;
  setProgress(n.progressMs, t.durationMs, !jump);
  if (n.playing) startTicker();
  else stopTicker();
}

function startTicker(): void {
  if (ticker) return;
  ticker = window.setInterval(() => {
    if (!now || !now.track || !now.playing) return;
    const pos = Math.min(now.progressMs + (Date.now() - receivedAt), now.track.durationMs);
    setProgress(pos, now.track.durationMs, true);
    if (pos >= now.track.durationMs) poll(); // track ended: fetch the next one now
  }, 1000);
}

function stopTicker(): void {
  clearInterval(ticker);
  ticker = 0;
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
    return;
  }
  const img = new Image();
  img.style.opacity = "0";
  img.onload = () => {
    if (artUrl !== url) return;
    box.appendChild(img);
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
  let body: unknown;
  if (action === "toggle") {
    action = now.playing ? "pause" : "play";
    // Optimistic: flip the icon and freeze/resume progress immediately.
    now.progressMs = Math.min(now.progressMs + (now.playing ? Date.now() - receivedAt : 0), now.track.durationMs);
    receivedAt = Date.now();
    now.playing = !now.playing;
    $("np").className = CARD + (now.playing ? " playing" : "");
    if (now.playing) startTicker();
    else stopTicker();
  } else if (action === "like") {
    action = now.track.liked ? "unlike" : "like";
    now.track.liked = action === "like";
    $("np-like").className = "np-like" + (now.track.liked ? " on" : "");
    body = { uri: now.track.uri };
  }
  api("/api/player/" + action, { method: "POST", body }).then(
    () => setTimeout(poll, 350),
    (err: Error) => {
      log(action + ": " + err.message);
      poll(); // resync to the truth
    },
  );
}

function fmt(ms: number): string {
  const s = Math.floor(ms / 1000);
  const r = s % 60;
  return Math.floor(s / 60) + ":" + (r < 10 ? "0" : "") + r;
}
