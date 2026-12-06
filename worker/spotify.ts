import { HttpError } from "./http";

/**
 * Spotify Web API, Authorization Code flow, single user. Only player/* endpoints are
 * used, which stay open to Development Mode apps after the Feb 2026 changes.
 *
 * KV layout (free tier: 1,000 writes/day, so never write per poll):
 *   spotify:refresh       refresh token (written at login, and if Spotify rotates it)
 *   spotify:access        { token, expires } JSON, ~24 writes/day
 *   spotify:state:<nonce> OAuth CSRF state, 10 min TTL
 */
const API = "https://api.spotify.com/v1";
const ACCOUNTS = "https://accounts.spotify.com";
const SCOPES = [
  "user-read-playback-state",
  "user-modify-playback-state",
  "user-read-currently-playing",
  "user-read-recently-played",
].join(" ");

export type SpotifyEnv = Pick<Env, "KV" | "SPOTIFY_CLIENT_ID" | "SPOTIFY_CLIENT_SECRET">;

export const isConfigured = (env: SpotifyEnv) => !!(env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET);

// ---------- OAuth ----------

export function redirectUri(req: Request): string {
  return new URL("/auth/spotify/callback", req.url).toString();
}

export async function loginRedirect(req: Request, env: SpotifyEnv): Promise<Response> {
  const state = crypto.randomUUID();
  await env.KV.put(`spotify:state:${state}`, "1", { expirationTtl: 600 });
  const url = new URL(`${ACCOUNTS}/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: env.SPOTIFY_CLIENT_ID,
    scope: SCOPES,
    redirect_uri: redirectUri(req),
    state,
  }).toString();
  return Response.redirect(url.toString(), 302);
}

export async function handleCallback(req: Request, env: SpotifyEnv): Promise<Response> {
  const params = new URL(req.url).searchParams;
  const state = params.get("state") ?? "";
  const code = params.get("code");
  if (params.get("error")) return page(`Spotify said: ${params.get("error")}`, 400);
  if (!code || !(await env.KV.get(`spotify:state:${state}`))) return page("Login expired or invalid. Start again.", 400);
  await env.KV.delete(`spotify:state:${state}`);

  const tokens = await tokenRequest(env, { grant_type: "authorization_code", code, redirect_uri: redirectUri(req) });
  if (!tokens.refresh_token) return page("Spotify returned no refresh token.", 502);
  await env.KV.put("spotify:refresh", tokens.refresh_token);
  await saveAccess(env, tokens);
  return page("Spotify connected. You can close this tab.", 200);
}

function page(message: string, status: number): Response {
  const html = `<!doctype html><meta name=viewport content="width=device-width"><title>Spotify</title>
<body style="background:#0e0e0e;color:#dcdcdc;font:15px Menlo,monospace;display:flex;align-items:center;justify-content:center;height:90vh">
<p>${message.replace(/[<>&"]/g, "")}</p>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

// ---------- tokens ----------

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
}

async function tokenRequest(env: SpotifyEnv, form: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${ACCOUNTS}/api/token`, {
    method: "POST",
    headers: {
      authorization: "Basic " + btoa(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`),
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new HttpError(502, `spotify token responded ${res.status}`);
  return res.json();
}

let memoryAccess: { token: string; expires: number } | null = null;

async function saveAccess(env: SpotifyEnv, t: TokenResponse): Promise<string> {
  // Refresh a minute early so in-flight calls never carry an expired token.
  memoryAccess = { token: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 };
  await env.KV.put("spotify:access", JSON.stringify(memoryAccess), { expirationTtl: Math.max(60, t.expires_in - 60) });
  return t.access_token;
}

/** Access token from memory, then KV, then a refresh. null = never logged in. */
async function accessToken(env: SpotifyEnv): Promise<string | null> {
  if (memoryAccess && memoryAccess.expires > Date.now()) return memoryAccess.token;
  const stored = await env.KV.get<{ token: string; expires: number }>("spotify:access", "json");
  if (stored && stored.expires > Date.now()) {
    memoryAccess = stored;
    return stored.token;
  }
  const refresh = await env.KV.get("spotify:refresh");
  if (!refresh) return null;
  const t = await tokenRequest(env, { grant_type: "refresh_token", refresh_token: refresh });
  if (t.refresh_token && t.refresh_token !== refresh) await env.KV.put("spotify:refresh", t.refresh_token);
  return saveAccess(env, t);
}

async function spotify(env: SpotifyEnv, path: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken(env);
  if (!token) throw new HttpError(409, "spotify not connected");
  const res = await fetch(API + path, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...init.headers },
    signal: AbortSignal.timeout(6000),
  });
  if (res.status === 401) memoryAccess = null;
  if (!res.ok && res.status !== 204) {
    const detail = await res.json<{ error?: { message?: string } }>().catch(() => null);
    throw new HttpError(res.status === 404 ? 404 : 502, `spotify: ${detail?.error?.message ?? res.status}`);
  }
  return res;
}

// ---------- now playing ----------

export interface Track {
  id: string;
  uri: string;
  title: string;
  artist: string;
  album: string;
  art: string | null;
  durationMs: number;
}

export interface NowPlaying {
  state: "off" | "login" | "idle" | "ok";
  playing: boolean;
  /**
   * false when Spotify has dropped the session (it does this a while after a pause) and
   * this is the remembered last track. Play still works: control() wakes a device.
   */
  active: boolean;
  progressMs: number;
  /** Server time of the reading, so the client can interpolate progress. */
  at: number;
  track: Track | null;
  /** First item in the queue, so the client can skip optimistically and preload art. */
  next: Track | null;
  device: { name: string; type: string } | null;
}

interface ApiImage {
  url: string;
  width: number | null;
}
interface ApiItem {
  id: string | null;
  uri: string;
  name: string;
  duration_ms: number;
  type?: "track" | "episode";
  artists?: { name: string }[];
  album?: { name: string; images: ApiImage[] };
  images?: ApiImage[];
  show?: { name: string; images?: ApiImage[] };
}
interface ApiDevice {
  id?: string | null;
  name: string;
  type: string;
  is_restricted?: boolean;
}
interface ApiPlayer {
  is_playing: boolean;
  progress_ms: number | null;
  device?: ApiDevice | null;
  context?: { uri: string } | null;
  item: ApiItem | null;
}

/** What to show, and how to resume, once Spotify forgets the session. */
interface Last {
  track: Track;
  progressMs: number;
  context: string | null;
  device: { id: string | null; name: string; type: string } | null;
  at: number;
}

const LAST_KEY = "spotify:last";
const QUEUE_TTL = 20000;
let last: Last | null = null;
let stored: Last | null = null;
let storedAt = 0;
let queue: { forId: string; at: number; next: Track | null } | null = null;

/** Test hook: forget per-isolate state. */
export function resetSpotifyMemory(): void {
  last = stored = queue = null;
  storedAt = 0;
  memoryAccess = null;
}

export async function getNowPlaying(env: SpotifyEnv): Promise<NowPlaying> {
  if (!isConfigured(env)) return empty("off");
  if (!(await accessToken(env))) return empty("login");

  const res = await spotify(env, "/me/player?additional_types=track,episode");
  const p = res.status === 204 ? null : await res.json<ApiPlayer>();
  if (!p || !p.item) return inactive(env);

  const n = toNowPlaying(p);
  last = {
    track: n.track!,
    progressMs: n.progressMs,
    context: p.context ? p.context.uri : null,
    device: p.device ? { id: p.device.id ?? null, name: p.device.name, type: p.device.type } : null,
    at: n.at,
  };
  // Save on pause, not per poll: KV allows 1,000 writes a day.
  if (!n.playing) await persist(env, last);
  n.next = await upNext(env, n.track!.id);
  return n;
}

const empty = (state: NowPlaying["state"]): NowPlaying => ({
  state,
  playing: false,
  active: false,
  progressMs: 0,
  at: Date.now(),
  track: null,
  next: null,
  device: null,
});

/** No active session: show the newest remembered track as paused. */
async function inactive(env: SpotifyEnv): Promise<NowPlaying> {
  const l = await remembered(env);
  if (!l) return empty("idle");
  return {
    state: "ok",
    playing: false,
    active: false,
    progressMs: l.progressMs,
    at: Date.now(),
    track: l.track,
    next: null,
    device: l.device ? { name: l.device.name, type: l.device.type } : null,
  };
}

/** Newest of: this isolate's last reading, the KV copy, Spotify's recently played. */
async function remembered(env: SpotifyEnv): Promise<Last | null> {
  const s = await readStored(env);
  if (last && (!s || last.at > s.at)) {
    await persist(env, last); // playback vanished mid-song without a pause
    return last;
  }
  if (s) return (last = s);
  try {
    const r = await spotify(env, "/me/player/recently-played?limit=1");
    const body = await r.json<{ items?: { track: ApiItem; context: { uri: string } | null }[] }>();
    const it = body.items && body.items[0];
    if (!it) return null;
    last = { track: toTrack(it.track), progressMs: 0, context: it.context ? it.context.uri : null, device: null, at: 0 };
    return last;
  } catch {
    return null;
  }
}

/** KV copy, re-read at most once a minute since other isolates may have saved newer. */
async function readStored(env: SpotifyEnv): Promise<Last | null> {
  if (Date.now() - storedAt < 60000) return stored;
  storedAt = Date.now();
  stored = await env.KV.get<Last>(LAST_KEY, "json");
  return stored;
}

const keyOf = (l: Last) => l.track.id + "@" + Math.round(l.progressMs / 1000);

async function persist(env: SpotifyEnv, l: Last): Promise<void> {
  const s = await readStored(env);
  if (s && (keyOf(s) === keyOf(l) || s.at > l.at)) return;
  stored = l;
  await env.KV.put(LAST_KEY, JSON.stringify(l));
}

async function upNext(env: SpotifyEnv, id: string): Promise<Track | null> {
  if (queue && queue.forId === id && Date.now() - queue.at < QUEUE_TTL) return queue.next;
  let next: Track | null = null;
  try {
    const q = await (await spotify(env, "/me/player/queue")).json<{ queue?: ApiItem[] }>();
    const first = q.queue && q.queue[0];
    next = first ? toTrack(first) : null;
  } catch {
    // The queue is a nicety; never fail the reading over it.
  }
  queue = { forId: id, at: Date.now(), next };
  return next;
}

export function toNowPlaying(p: ApiPlayer): NowPlaying {
  return {
    state: p.item ? "ok" : "idle",
    playing: p.is_playing && !!p.item,
    active: true,
    progressMs: p.progress_ms ?? 0,
    at: Date.now(),
    device: p.device ? { name: p.device.name, type: p.device.type } : null,
    track: p.item ? toTrack(p.item) : null,
    next: null,
  };
}

/** Tracks and podcast episodes share one shape; the show stands in for artist and album. */
function toTrack(i: ApiItem): Track {
  const ep = i.type === "episode";
  const show = i.show ? i.show.name : "";
  return {
    id: i.id ?? i.uri,
    uri: i.uri,
    title: i.name,
    artist: ep ? show : (i.artists ?? []).map((a) => a.name).join(", "),
    album: ep ? show : (i.album?.name ?? ""),
    art: pickArt((ep ? i.images || (i.show && i.show.images) : i.album?.images) ?? []),
    durationMs: i.duration_ms,
  };
}

/** Smallest image at least 300 px wide (the cover is 176 px at 2x), else the largest. */
function pickArt(images: ApiImage[]): string | null {
  const sorted = images.slice().sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((i) => (i.width ?? 0) >= 300) ?? sorted[sorted.length - 1])?.url ?? null;
}

// ---------- controls ----------

export type PlayerAction = "play" | "pause" | "next" | "previous";

export async function control(env: SpotifyEnv, action: string): Promise<void> {
  const send = (path: string, method: string) =>
    spotify(env, path, { method }).catch((e: unknown) => {
      // 404 is Spotify's "no active device": nothing is playing anywhere.
      if (e instanceof HttpError && e.status === 404) throw new HttpError(409, "nothing playing");
      throw e;
    });
  switch (action) {
    case "play":
      try {
        await spotify(env, "/me/player/play", { method: "PUT" });
      } catch (e) {
        if (!(e instanceof HttpError && e.status === 404)) throw e;
        await resume(env);
      }
      return;
    case "pause":
      await send("/me/player/pause", "PUT");
      return;
    case "next":
      await send("/me/player/next", "POST");
      return;
    case "previous":
      await send("/me/player/previous", "POST");
      return;
    default:
      throw new HttpError(404, "unknown action");
  }
}

/**
 * The session timed out: wake the last device (or any open one) and start the
 * remembered track where it was paused, inside its album or playlist when possible.
 */
async function resume(env: SpotifyEnv): Promise<void> {
  const prev = await remembered(env);
  const { devices } = await (await spotify(env, "/me/player/devices")).json<{ devices: ApiDevice[] }>();
  const usable = devices.filter((d) => d.id && !d.is_restricted);
  const dev = usable.find((d) => !!prev && !!prev.device && d.id === prev.device.id) ?? usable[0];
  if (!dev) throw new HttpError(409, "open Spotify on a device");

  const put = (path: string, body: unknown) =>
    spotify(env, path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  if (!prev) {
    await put("/me/player", { device_ids: [dev.id], play: true });
    return;
  }
  const path = "/me/player/play?device_id=" + encodeURIComponent(dev.id!);
  const position_ms = prev.progressMs;
  if (prev.context) {
    try {
      await put(path, { context_uri: prev.context, offset: { uri: prev.track.uri }, position_ms });
      return;
    } catch {
      // Some contexts (artist radio, collections) reject an offset; play the track alone.
    }
  }
  await put(path, { uris: [prev.track.uri], position_ms });
}
