import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { control, getNowPlaying, resetSpotifyMemory, toNowPlaying } from "../worker/spotify";

const kv = new Map<string, string>();
let puts = 0;
const env = {
  SPOTIFY_CLIENT_ID: "id",
  SPOTIFY_CLIENT_SECRET: "secret",
  KV: {
    get: async (k: string, type?: string) => {
      const v = kv.get(k) ?? null;
      return v && type === "json" ? JSON.parse(v) : v;
    },
    put: async (k: string, v: string) => {
      if (k === "spotify:last") puts++;
      kv.set(k, v);
    },
    delete: async (k: string) => void kv.delete(k),
  },
} as unknown as Env;

type Route = (init: RequestInit) => Response;
let routes: Record<string, Route> = {};
const calls: { key: string; body: unknown }[] = [];

const art = [{ url: "https://i.scdn.co/300", width: 300 }];
const item = (id: string) => ({
  id,
  uri: "spotify:track:" + id,
  name: "Song " + id,
  duration_ms: 200000,
  type: "track" as const,
  artists: [{ name: "A" }],
  album: { name: "Album", images: art },
});
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const noDevice = () => json({ error: { status: 404, message: "Player command failed: No active device found" } }, 404);

beforeEach(() => {
  resetSpotifyMemory();
  kv.clear();
  puts = 0;
  calls.length = 0;
  routes = {};
  kv.set("spotify:access", JSON.stringify({ token: "t", expires: Date.now() + 3600e3 }));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const key = (init.method ?? "GET") + " " + u.pathname;
    calls.push({ key: key + u.search, body: init.body ? JSON.parse(String(init.body)) : null });
    const route = routes[key];
    if (!route) throw new Error("unexpected " + key);
    return route(init);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("now playing", () => {
  it("keeps the last track as paused once Spotify drops the session", async () => {
    routes["GET /v1/me/player"] = () =>
      json({ is_playing: false, progress_ms: 42000, device: { id: "d1", name: "Phone", type: "Smartphone" }, context: { uri: "spotify:album:x" }, item: item("a") });
    routes["GET /v1/me/player/queue"] = () => json({ queue: [item("b")] });

    const paused = await getNowPlaying(env);
    expect(paused).toMatchObject({ state: "ok", playing: false, active: true, next: { id: "b" } });
    await getNowPlaying(env); // same pause: no second KV write
    expect(puts).toBe(1);

    routes["GET /v1/me/player"] = () => new Response(null, { status: 204 });
    resetSpotifyMemory(); // a fresh isolate only has KV
    kv.set("spotify:access", JSON.stringify({ token: "t", expires: Date.now() + 3600e3 }));
    const gone = await getNowPlaying(env);
    expect(gone).toMatchObject({ state: "ok", playing: false, active: false, progressMs: 42000, device: { name: "Phone" } });
    expect(gone.track).toMatchObject({ id: "a", title: "Song a", art: "https://i.scdn.co/300" });
  });

  it("falls back to recently played with nothing remembered", async () => {
    routes["GET /v1/me/player"] = () => new Response(null, { status: 204 });
    routes["GET /v1/me/player/recently-played"] = () => json({ items: [{ track: item("r"), context: null }] });
    expect(await getNowPlaying(env)).toMatchObject({ state: "ok", active: false, track: { id: "r" } });
  });

  it("maps podcast episodes onto the show", () => {
    const n = toNowPlaying({
      is_playing: true,
      progress_ms: 0,
      item: { id: "e", uri: "spotify:episode:e", name: "Ep 1", duration_ms: 1, type: "episode", images: art, show: { name: "The Show" } },
    });
    expect(n.track).toMatchObject({ title: "Ep 1", artist: "The Show", art: "https://i.scdn.co/300" });
  });
});

describe("controls", () => {
  it("wakes the last device and resumes in context when no session is active", async () => {
    kv.set(
      "spotify:last",
      JSON.stringify({
        track: toNowPlaying({ is_playing: false, progress_ms: 0, item: item("a") }).track,
        progressMs: 42000,
        context: "spotify:album:x",
        device: { id: "d1", name: "Phone", type: "Smartphone" },
        at: 1,
      }),
    );
    routes["PUT /v1/me/player/play"] = (init) => (init.body ? new Response(null, { status: 202 }) : noDevice());
    routes["GET /v1/me/player/devices"] = () =>
      json({ devices: [{ id: "d0", name: "Mac", type: "Computer" }, { id: "d1", name: "Phone", type: "Smartphone" }] });

    await control(env, "play");
    const play = calls[calls.length - 1]!;
    expect(play.key).toBe("PUT /v1/me/player/play?device_id=d1");
    expect(play.body).toEqual({ context_uri: "spotify:album:x", offset: { uri: "spotify:track:a" }, position_ms: 42000 });
  });

  it("says to open Spotify when no device is available", async () => {
    routes["PUT /v1/me/player/play"] = noDevice;
    routes["GET /v1/me/player/devices"] = () => json({ devices: [] });
    routes["GET /v1/me/player/recently-played"] = () => json({ items: [] });
    await expect(control(env, "play")).rejects.toMatchObject({ status: 409 });
  });

  it("reports skips with no active device as a conflict, not a server error", async () => {
    routes["POST /v1/me/player/next"] = noDevice;
    await expect(control(env, "next")).rejects.toMatchObject({ status: 409 });
  });
});
