import { config } from "./config";
import { fetchJson } from "./http";

export interface Weather {
  location: string;
  temp: number;
  feelsLike: number;
  code: number;
  condition: string;
  isDay: boolean;
  /** Local "HH:MM". */
  sunrise: string;
  sunset: string;
  /** The current hour and the next five, local "HH:MM". */
  hourly: { time: string; temp: number }[];
  /** Today plus the next 5 days. */
  daily: { date: string; high: number; low: number; code: number; condition: string }[];
}

interface OpenMeteo {
  current: { time: string; temperature_2m: number; apparent_temperature: number; weather_code: number; is_day: number };
  hourly: { time: string[]; temperature_2m: number[] };
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    sunrise: string[];
    sunset: string[];
  };
}

export async function getWeather(): Promise<Weather> {
  const { lat, lon } = config.location;
  const url =
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${lat}&longitude=${lon}&timezone=${encodeURIComponent(config.timezone)}` +
    "&current=temperature_2m,apparent_temperature,weather_code,is_day" +
    "&hourly=temperature_2m" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset" +
    "&forecast_days=6";
  return toWeather(await fetchJson<OpenMeteo>(url));
}

export function toWeather(d: OpenMeteo): Weather {
  // Local ISO times ("2026-12-05T14:00") sort lexically; start from the current hour.
  const thisHour = d.current.time.slice(0, 13);
  const hourly: Weather["hourly"] = [];
  for (let i = 0; i < d.hourly.time.length && hourly.length < 6; i++) {
    const t = d.hourly.time[i]!;
    if (t.slice(0, 13) >= thisHour) hourly.push({ time: t.slice(11, 16), temp: Math.round(d.hourly.temperature_2m[i]!) });
  }
  const daily = d.daily.time.map((date, i) => ({
    date,
    high: Math.round(d.daily.temperature_2m_max[i]!),
    low: Math.round(d.daily.temperature_2m_min[i]!),
    code: d.daily.weather_code[i]!,
    condition: describe(d.daily.weather_code[i]!),
  }));
  return {
    location: config.location.name,
    temp: Math.round(d.current.temperature_2m),
    feelsLike: Math.round(d.current.apparent_temperature),
    code: d.current.weather_code,
    condition: describe(d.current.weather_code),
    isDay: d.current.is_day === 1,
    sunrise: d.daily.sunrise[0]!.slice(11, 16),
    sunset: d.daily.sunset[0]!.slice(11, 16),
    hourly,
    daily,
  };
}

/** WMO weather interpretation codes, as used by Open-Meteo. */
export function describe(code: number): string {
  if (code === 0) return "Clear";
  if (code <= 2) return "Partly Cloudy";
  if (code === 3) return "Overcast";
  if (code <= 48) return "Fog";
  if (code <= 57) return "Drizzle";
  if (code <= 67) return "Rain";
  if (code <= 77) return "Snow";
  if (code <= 82) return "Showers";
  if (code <= 86) return "Snow Showers";
  return "Thunderstorm";
}
