import { config } from "./config";
import { fetchJson } from "./http";

export interface Weather {
  location: string;
  temp: number;
  feelsLike: number;
  code: number;
  condition: string;
  isDay: boolean;
  high: number;
  low: number;
  sunrise: string;
  sunset: string;
  /** Current hour plus the next 11, local time "HH:MM". */
  hourly: { time: string; temp: number; code: number }[];
}

interface OpenMeteo {
  current: { time: string; temperature_2m: number; apparent_temperature: number; weather_code: number; is_day: number };
  hourly: { time: string[]; temperature_2m: number[]; weather_code: number[] };
  daily: { temperature_2m_max: number[]; temperature_2m_min: number[]; sunrise: string[]; sunset: string[] };
}

export async function getWeather(): Promise<Weather> {
  const { lat, lon } = config.location;
  const url =
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${lat}&longitude=${lon}&timezone=${encodeURIComponent(config.timezone)}` +
    "&current=temperature_2m,apparent_temperature,weather_code,is_day" +
    "&hourly=temperature_2m,weather_code" +
    "&daily=temperature_2m_max,temperature_2m_min,sunrise,sunset" +
    "&forecast_days=2";
  return toWeather(await fetchJson<OpenMeteo>(url));
}

export function toWeather(d: OpenMeteo): Weather {
  const hourly: Weather["hourly"] = [];
  // Open-Meteo times are local ISO strings ("2026-12-05T14:00"), so they sort lexically.
  const thisHour = d.current.time.slice(0, 13);
  for (let i = 0; i < d.hourly.time.length && hourly.length < 12; i++) {
    const t = d.hourly.time[i]!;
    if (t.slice(0, 13) < thisHour) continue;
    hourly.push({ time: t.slice(11, 16), temp: round(d.hourly.temperature_2m[i]!), code: d.hourly.weather_code[i]! });
  }
  return {
    location: config.location.name,
    temp: round(d.current.temperature_2m),
    feelsLike: round(d.current.apparent_temperature),
    code: d.current.weather_code,
    condition: describe(d.current.weather_code),
    isDay: d.current.is_day === 1,
    high: round(d.daily.temperature_2m_max[0]!),
    low: round(d.daily.temperature_2m_min[0]!),
    sunrise: d.daily.sunrise[0]!.slice(11, 16),
    sunset: d.daily.sunset[0]!.slice(11, 16),
    hourly,
  };
}

const round = (n: number) => Math.round(n);

/** WMO weather interpretation codes, as used by Open-Meteo. */
export function describe(code: number): string {
  if (code === 0) return "Clear";
  if (code <= 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code <= 48) return "Fog";
  if (code <= 57) return "Drizzle";
  if (code <= 67) return "Rain";
  if (code <= 77) return "Snow";
  if (code <= 82) return "Showers";
  if (code <= 86) return "Snow showers";
  return "Thunderstorm";
}
