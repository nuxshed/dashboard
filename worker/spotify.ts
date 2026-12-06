import { HttpError } from "./http";

/**
 * Spotify Web API, Authorization Code flow, single user. Only endpoints still open to
 * Development Mode apps after the Feb 2026 changes are used (player/*, /me/library).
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
  "user-library-read",
  "user-library-modify",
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

export interface NowPlaying {
  state: "off" | "login" | "idle" | "ok";
  playing: boolean;
  progressMs: number;
  /** Server time of the reading, so the client can interpolate progress. */
  at: number;
  track: {
    id: string;
    uri: string;
    title: string;
    artist: string;
    album: string;
    art: string | null;
    durationMs: number;
    liked: boolean | null;
  } | null;
  device: { name: string; type: string } | null;
}

interface ApiImage {
  url: string;
  width: number | null;
}
interface ApiPlayer {
  is_playing: boolean;
  progress_ms: number | null;
  device?: { name: string; type: string } | null;
  item: {
    id: string;
    uri: string;
    name: string;
    duration_ms: number;
    artists?: { name: string }[];
    album?: { name: string; images: ApiImage[] };
  } | null;
}

const likedCache = new Map<string, boolean>();

export async function getNowPlaying(env: SpotifyEnv): Promise<NowPlaying> {
  const empty = (state: NowPlaying["state"]): NowPlaying => ({ state, playing: false, progressMs: 0, at: Date.now(), track: null, device: null });
  if (!isConfigured(env)) return empty("off");
  if (!(await accessToken(env))) return empty("login");

  const res = await spotify(env, "/me/player?additional_types=track");
  if (res.status === 204) return empty("idle");
  const p = await res.json<ApiPlayer>();
  const now = toNowPlaying(p);
  if (now.track) now.track.liked = await isLiked(env, now.track.uri);
  return now;
}

export function toNowPlaying(p: ApiPlayer): NowPlaying {
  const item = p.item;
  return {
    state: item ? "ok" : "idle",
    playing: p.is_playing && !!item,
    progressMs: p.progress_ms ?? 0,
    at: Date.now(),
    device: p.device ? { name: p.device.name, type: p.device.type } : null,
    track: item
      ? {
          id: item.id,
          uri: item.uri,
          title: item.name,
          artist: (item.artists ?? []).map((a) => a.name).join(", "),
          album: item.album?.name ?? "",
          art: pickArt(item.album?.images ?? []),
          durationMs: item.duration_ms,
          liked: null,
        }
      : null,
  };
}

/** Smallest image at least 300 px wide (the card is 132 px at 2x), else the largest. */
function pickArt(images: ApiImage[]): string | null {
  const sorted = images.slice().sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((i) => (i.width ?? 0) >= 300) ?? sorted[sorted.length - 1])?.url ?? null;
}

/** Checked once per track and remembered; failures just hide the heart state. */
async function isLiked(env: SpotifyEnv, uri: string): Promise<boolean | null> {
  const hit = likedCache.get(uri);
  if (hit !== undefined) return hit;
  try {
    const res = await spotify(env, `/me/library/contains?uris=${encodeURIComponent(uri)}`);
    const body = await res.json<boolean[]>();
    const liked = !!body[0];
    if (likedCache.size > 200) likedCache.clear();
    likedCache.set(uri, liked);
    return liked;
  } catch {
    return null;
  }
}

// ---------- controls ----------

export type PlayerAction = "play" | "pause" | "next" | "previous" | "like" | "unlike";

export async function control(env: SpotifyEnv, action: string, body: { uri?: string }): Promise<void> {
  switch (action) {
    case "play":
      await spotify(env, "/me/player/play", { method: "PUT" });
      return;
    case "pause":
      await spotify(env, "/me/player/pause", { method: "PUT" });
      return;
    case "next":
      await spotify(env, "/me/player/next", { method: "POST" });
      return;
    case "previous":
      await spotify(env, "/me/player/previous", { method: "POST" });
      return;
    case "like":
    case "unlike": {
      const uri = body.uri ?? "";
      if (!/^spotify:track:[A-Za-z0-9]{10,40}$/.test(uri)) throw new HttpError(400, "bad track uri");
      await spotify(env, `/me/library?uris=${encodeURIComponent(uri)}`, { method: action === "like" ? "PUT" : "DELETE" });
      likedCache.set(uri, action === "like");
      return;
    }
    default:
      throw new HttpError(404, "unknown action");
  }
}
