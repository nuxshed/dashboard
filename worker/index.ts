import { isAuthorized } from "./auth";
import { config } from "./config";
import { error, HttpError, json } from "./http";
import { getSnapshot } from "./snapshot";

type Handler = (req: Request, env: Env) => Promise<Response> | Response;

/** Authenticated routes, keyed by "METHOD /path". */
const routes: Record<string, Handler> = {
  "GET /api/snapshot": async () => json(await getSnapshot()),

  // Client-side errors from the iPad (no Web Inspector there). Shows up in `wrangler tail`
  // and Workers Logs.
  "POST /api/log": async (req) => {
    // Redact anything that looks like the dashboard key before it reaches logs.
    const text = (await req.text()).slice(0, config.logLimit).replace(/([?&]k=)[^&\s"]+/g, "$1[redacted]");
    console.warn("client:", text);
    return new Response(null, { status: 204 });
  },
};

export default {
  async fetch(req, env): Promise<Response> {
    const { pathname } = new URL(req.url);

    // Unauthenticated: deploy smoke test and uptime checks. Leaks nothing but the build id.
    if (pathname === "/api/health") return json({ ok: true, version: env.VERSION });

    if (pathname.startsWith("/api/")) {
      if (!isAuthorized(req, env.DASH_KEY)) return error(401, "unauthorized");
      const handler = routes[`${req.method} ${pathname}`];
      if (!handler) return error(404, "not found");
      try {
        return await handler(req, env);
      } catch (err) {
        console.error(`${req.method} ${pathname}`, err);
        return err instanceof HttpError ? error(err.status, err.message) : error(500, "internal error");
      }
    }

    // /auth/* is reserved for the Spotify OAuth routes (build step 3).
    if (pathname.startsWith("/auth/")) return error(404, "not found");

    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
