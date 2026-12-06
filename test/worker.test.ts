import { afterEach, describe, expect, it, vi } from "vitest";
import { isAuthorized, safeEqual } from "../worker/auth";
import worker from "../worker/index";
import { describe as describeCode, toWeather } from "../worker/weather";

const KEY = "test-key-123";
const env = {
  DASH_KEY: KEY,
  VERSION: "abc123",
  ASSETS: { fetch: async () => new Response("asset") },
  KV: {},
} as unknown as Env;

const call = (path: string, init?: RequestInit) =>
  worker.fetch(new Request("https://dash.test" + path, init) as never, env);

afterEach(() => vi.restoreAllMocks());

describe("auth", () => {
  it("compares in constant time and exactly", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "a")).toBe(false);
  });

  it("accepts header or k param, rejects missing key config", () => {
    expect(isAuthorized(new Request("https://x/api", { headers: { "x-dash-key": KEY } }), KEY)).toBe(true);
    expect(isAuthorized(new Request(`https://x/api?k=${KEY}`), KEY)).toBe(true);
    expect(isAuthorized(new Request("https://x/api"), KEY)).toBe(false);
    expect(isAuthorized(new Request(`https://x/api?k=${KEY}`), undefined)).toBe(false);
  });
});

describe("routing", () => {
  it("serves health without auth", async () => {
    const res = await call("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: "abc123" });
  });

  it("rejects unauthenticated API calls", async () => {
    expect((await call("/api/snapshot")).status).toBe(401);
  });

  it("404s unknown API routes when authenticated", async () => {
    const res = await call("/api/nope", { headers: { "x-dash-key": KEY } });
    expect(res.status).toBe(404);
  });

  it("falls through to static assets", async () => {
    expect(await (await call("/")).text()).toBe("asset");
  });

  it("accepts client logs and redacts the key", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const body = `boom @https://dash.test/?k=${KEY}&x=1`;
    const res = await call("/api/log", { method: "POST", body, headers: { "x-dash-key": KEY } });
    expect(res.status).toBe(204);
    expect(warn.mock.calls[0]!.join(" ")).not.toContain(KEY);
  });
});

describe("weather", () => {
  it("maps Open-Meteo to the snapshot shape", () => {
    const hours = Array.from({ length: 48 }, (_, i) => `2026-12-0${5 + Math.floor(i / 24)}T${String(i % 24).padStart(2, "0")}:00`);
    const days = ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"];
    const w = toWeather({
      current: { time: "2026-12-05T14:15", temperature_2m: 27.6, apparent_temperature: 30.2, weather_code: 2, is_day: 1 },
      hourly: { time: hours, temperature_2m: hours.map((_, i) => 20 + i / 2) },
      daily: {
        time: days,
        weather_code: days.map(() => 61),
        temperature_2m_max: days.map(() => 29.4),
        temperature_2m_min: days.map(() => 17.2),
        sunrise: days.map((d) => `${d}T06:31`),
        sunset: days.map((d) => `${d}T17:41`),
      },
    });
    expect(w).toMatchObject({ location: "Hyderabad, India", temp: 28, feelsLike: 30, condition: "Partly Cloudy", sunrise: "06:31", isDay: true });
    expect(w.hourly).toHaveLength(6);
    expect(w.hourly[0]).toEqual({ time: "14:00", temp: 27 });
    expect(w.daily).toHaveLength(6);
    expect(w.daily[1]).toEqual({ date: "2026-12-06", high: 29, low: 17, code: 61, condition: "Rain" });
  });

  it("describes WMO codes", () => {
    expect(describeCode(0)).toBe("Clear");
    expect(describeCode(63)).toBe("Rain");
    expect(describeCode(95)).toBe("Thunderstorm");
  });
});
