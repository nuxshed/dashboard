import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import { toNowPlaying } from "../worker/spotify";
import { localMidnightUtc } from "../worker/time";
import { toTasks } from "../worker/todoist";

const KEY = "test-key-123";
const kv = new Map<string, string>();
const env = {
  DASH_KEY: KEY,
  VERSION: "t",
  TODOIST_TOKEN: "",
  SPOTIFY_CLIENT_ID: "",
  SPOTIFY_CLIENT_SECRET: "",
  ASSETS: { fetch: async () => new Response("asset") },
  KV: {
    get: async (k: string) => kv.get(k) ?? null,
    put: async (k: string, v: string) => void kv.set(k, v),
    delete: async (k: string) => void kv.delete(k),
  },
} as unknown as Env;
const auth = { "x-dash-key": KEY };
const call = (path: string, init?: RequestInit, e: Env = env) =>
  worker.fetch(new Request("https://dash.test" + path, init) as never, e);

describe("todoist mapping", () => {
  const task = (id: string, priority: number, due: string | null, datetime?: string) => ({
    id,
    content: "task " + id,
    priority,
    project_id: "p1",
    parent_id: null as string | null,
    child_order: Number(id),
    due: due ? { date: due, datetime: datetime ?? null, is_recurring: false } : null,
  });

  it("groups today/overdue before inbox, then sorts by priority and time", () => {
    const out = toTasks(
      [
        task("1", 1, "2026-12-06"),
        task("2", 4, "2026-12-06", "2026-12-06T18:00:00"),
        task("3", 4, "2026-12-06", "2026-12-06T09:30:00"),
        task("4", 2, "2026-12-04"),
        task("5", 4, null),
        task("6", 1, "2026-12-09"),
      ],
      { p1: "Inbox" },
      "2026-12-06",
    );
    expect(out.map((t) => t.id)).toEqual(["3", "2", "4", "1", "5", "6"]);
    expect(out[0]).toMatchObject({ time: "09:30", group: "today", date: null, overdue: false });
    expect(out[2]).toMatchObject({ overdue: true, group: "today", date: "Dec 4" });
    expect(out[4]).toMatchObject({ group: "inbox", date: null });
    expect(out[5]).toMatchObject({ group: "inbox", date: "Dec 9", parentId: null, order: 6 });
  });

  it("computes local midnight in UTC for IST", () => {
    expect(localMidnightUtc("2026-12-06").toISOString()).toBe("2026-12-05T18:30:00.000Z");
  });
});

describe("spotify mapping", () => {
  it("maps the player and picks >=300px art", () => {
    const n = toNowPlaying({
      is_playing: true,
      progress_ms: 61000,
      device: { name: "MacBook", type: "Computer" },
      item: {
        id: "abc",
        uri: "spotify:track:abc",
        name: "Song",
        duration_ms: 200000,
        artists: [{ name: "A" }, { name: "B" }],
        album: {
          name: "Album",
          images: [
            { url: "https://i.scdn.co/640", width: 640 },
            { url: "https://i.scdn.co/300", width: 300 },
            { url: "https://i.scdn.co/64", width: 64 },
          ],
        },
      },
    });
    expect(n).toMatchObject({ state: "ok", playing: true, progressMs: 61000, device: { name: "MacBook" } });
    expect(n.track).toMatchObject({ title: "Song", artist: "A, B", art: "https://i.scdn.co/300" });
  });
});

describe("integration routes", () => {
  it("reports Spotify as not set up without secrets", async () => {
    const res = await call("/api/now", { headers: auth });
    expect(await res.json()).toMatchObject({ state: "off", track: null });
  });

  it("asks for login when configured but never authorized", async () => {
    const e = { ...env, SPOTIFY_CLIENT_ID: "id", SPOTIFY_CLIENT_SECRET: "secret" } as Env;
    const res = await call("/api/now", { headers: auth }, e);
    expect(await res.json()).toMatchObject({ state: "login" });
  });

  it("guards the Spotify login with the dashboard key and redirects with state", async () => {
    const e = { ...env, SPOTIFY_CLIENT_ID: "id", SPOTIFY_CLIENT_SECRET: "secret" } as Env;
    expect((await call("/auth/spotify/login", {}, e)).status).toBe(401);
    const res = await call(`/auth/spotify/login?k=${KEY}`, { redirect: "manual" }, e);
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.host).toBe("accounts.spotify.com");
    expect(loc.searchParams.get("redirect_uri")).toBe("https://dash.test/auth/spotify/callback");
    expect(kv.has(`spotify:state:${loc.searchParams.get("state")}`)).toBe(true);
  });

  it("rejects a callback with an unknown state", async () => {
    const res = await call("/auth/spotify/callback?code=x&state=nope");
    expect(res.status).toBe(400);
  });

  it("409s task actions when Todoist is not configured", async () => {
    expect((await call("/api/tasks/123/close", { method: "POST", headers: auth })).status).toBe(409);
    expect((await call("/api/tasks", { method: "POST", headers: auth, body: '{"text":"milk"}' })).status).toBe(409);
  });

  it("405s wrong methods", async () => {
    expect((await call("/api/tasks", { headers: auth })).status).toBe(405);
  });
});
