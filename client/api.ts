import { load, save } from "./storage";

const KEY_STORAGE = "dash.key";
const TIMEOUT_MS = 8000;

/**
 * The dashboard key arrives once via `/?k=...` (the home-screen bookmark keeps it)
 * and is remembered in localStorage.
 */
function resolveKey(): string {
  const match = /[?&]k=([^&#]+)/.exec(window.location.search);
  if (match) {
    const k = decodeURIComponent(match[1]!);
    save(KEY_STORAGE, k);
    return k;
  }
  return load(KEY_STORAGE) || "";
}

export const dashKey = resolveKey();

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Single entry point for every network call: auth header, JSON, 8 s timeout. */
export function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const method = (init && init.method) || "GET";
  const headers: Record<string, string> = { "x-dash-key": dashKey };
  let body: string | undefined;
  if (init && init.body !== undefined) {
    headers["content-type"] = "application/json";
    body = typeof init.body === "string" ? init.body : JSON.stringify(init.body);
  }

  // AbortController exists on iOS 12.2+, but race a timer too in case abort is ignored.
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (ctrl) ctrl.abort();
      reject(new ApiError(0, "timeout " + path));
    }, TIMEOUT_MS);

    fetch(path, { method, headers, body, signal: ctrl ? ctrl.signal : undefined, cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new ApiError(res.status, res.status + " " + path);
        return res.status === 204 ? (null as T) : (res.json() as Promise<T>);
      })
      .then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (err) => {
          clearTimeout(timer);
          reject(err instanceof ApiError ? err : new ApiError(0, "network " + path));
        },
      );
  });
}

/** Fire-and-forget log line to the Worker. Never throws. */
export function sendLog(msg: string): void {
  api("/api/log", { method: "POST", body: msg }).catch(() => {});
}
