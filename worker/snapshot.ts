import { cached } from "./cache";
import { config } from "./config";
import { getWeather, type Weather } from "./weather";

export interface Snapshot {
  generatedAt: string;
  weather: Weather | null;
  /** Sources that failed this round; the client keeps its last good value for them. */
  errors: string[];
}

export const SNAPSHOT_KEY = "snapshot-v1";

export function getSnapshot(): Promise<Snapshot> {
  return cached(SNAPSHOT_KEY, config.snapshotTtl, build);
}

async function build(): Promise<Snapshot> {
  const [weather] = await Promise.allSettled([getWeather()]);
  const errors: string[] = [];
  const value = <T>(name: string, r: PromiseSettledResult<T>): T | null => {
    if (r.status === "fulfilled") return r.value;
    errors.push(name);
    console.error(`snapshot: ${name} failed`, r.reason);
    return null;
  };
  return {
    generatedAt: new Date().toISOString(),
    weather: value("weather", weather),
    errors,
  };
}
