import { isAuthorized } from "./auth";
import { config } from "./config";
import { error, HttpError, json } from "./http";
import { getSnapshot } from "./snapshot";
import { control, getNowPlaying, handleCallback, isConfigured, loginRedirect } from "./spotify";
import { addTask, closeTask } from "./todoist";

type Handler = (req: Request, env: Env, params: string[]) => Promise<Response> | Response;

/** Authenticated API routes: [method, path pattern, handler]. Patterns capture with ([^/]+). */
const routes: [string, RegExp, Handler][] = [
  ["GET", /^\/api\/snapshot$/, async (_req, env) => json(await getSnapshot(env))],

  ["GET", /^\/api\/now$/, async (_req, env) => json(await getNowPlaying(env))],

  [
    "POST",
    /^\/api\/player\/([a-z]+)$/,
    async (_req, env, [action]) => {
      if (!isConfigured(env)) throw new HttpError(409, "spotify not configured");
      await control(env, action!);
      return new Response(null, { status: 204 });
    },
  ],

  [
    "POST",
    /^\/api\/tasks\/([\w-]+)\/close$/,
    async (_req, env, [id]) => {
      await closeTask(requireTodoist(env), id!);
      return new Response(null, { status: 204 });
    },
  ],

  [
    "POST",
    /^\/api\/tasks$/,
    async (req, env) => {
      const { text } = await body<{ text?: unknown }>(req);
      if (typeof text !== "string") throw new HttpError(400, "text required");
      await addTask(requireTodoist(env), text);
      return new Response(null, { status: 204 });
    },
  ],

  // Client-side errors from the iPad (no Web Inspector there). Shows up in `wrangler tail`.
  [
    "POST",
    /^\/api\/log$/,
    async (req) => {
      // Redact anything that looks like the dashboard key before it reaches logs.
      const text = (await req.text()).slice(0, config.logLimit).replace(/([?&]k=)[^&\s"]+/g, "$1[redacted]");
      console.warn("client:", text);
      return new Response(null, { status: 204 });
    },
  ],
];

function requireTodoist(env: Env): string {
  if (!env.TODOIST_TOKEN) throw new HttpError(409, "todoist not configured");
  return env.TODOIST_TOKEN;
}

async function body<T = Record<string, unknown>>(req: Request): Promise<T> {
  const text = await req.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, "invalid json");
  }
}

async function handle(req: Request, env: Env, pathname: string): Promise<Response> {
  try {
    // One-time Spotify login from a laptop: /auth/spotify/login?k=<DASH_KEY>.
    if (pathname === "/auth/spotify/login") {
      if (!isAuthorized(req, env.DASH_KEY)) return error(401, "unauthorized");
      if (!isConfigured(env)) return error(409, "set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET first");
      return await loginRedirect(req, env);
    }
    // Protected by the single-use state nonce stored at login.
    if (pathname === "/auth/spotify/callback") return await handleCallback(req, env);

    if (!isAuthorized(req, env.DASH_KEY)) return error(401, "unauthorized");
    for (const [method, pattern, handler] of routes) {
      const m = pattern.exec(pathname);
      if (m) return req.method === method ? await handler(req, env, m.slice(1)) : error(405, "method not allowed");
    }
    return error(404, "not found");
  } catch (err) {
    console.error(`${req.method} ${pathname}`, err);
    return err instanceof HttpError ? error(err.status, err.message) : error(500, "internal error");
  }
}

export default {
  async fetch(req, env): Promise<Response> {
    const { pathname } = new URL(req.url);
    // Unauthenticated: deploy smoke test and uptime checks. Leaks nothing but the build id.
    if (pathname === "/api/health") return json({ ok: true, version: env.VERSION });
    if (pathname.startsWith("/api/") || pathname.startsWith("/auth/")) return handle(req, env, pathname);
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
