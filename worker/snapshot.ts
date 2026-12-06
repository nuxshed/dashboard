import { getTodo, type Todo } from "./todoist";
import { getWeather, type Weather } from "./weather";
import { cached } from "./cache";
import { config } from "./config";

export type SourceState = "ok" | "off" | "error";

export interface Snapshot {
  generatedAt: string;
  weather: Weather | null;
  todo: Todo | null;
  /** Per-source health; the client keeps its last good value for anything not "ok". */
  status: { weather: SourceState; todoist: SourceState };
}

export async function getSnapshot(env: Env): Promise<Snapshot> {
  const [weather, todo] = await Promise.allSettled([
    // Bump the key whenever the Weather shape changes, so stale cached shapes never reach clients.
    cached("weather-v3", config.ttl.weather, getWeather),
    env.TODOIST_TOKEN ? getTodo(env.TODOIST_TOKEN) : Promise.resolve(null),
  ]);
  const value = <T>(name: string, r: PromiseSettledResult<T>): T | null => {
    if (r.status === "fulfilled") return r.value;
    console.error(`snapshot: ${name} failed`, r.reason);
    return null;
  };
  const state = (r: PromiseSettledResult<unknown>, configured = true): SourceState =>
    !configured ? "off" : r.status === "fulfilled" ? "ok" : "error";
  return {
    generatedAt: new Date().toISOString(),
    weather: value("weather", weather),
    todo: value("todoist", todo),
    status: { weather: state(weather), todoist: state(todo, !!env.TODOIST_TOKEN) },
  };
}
