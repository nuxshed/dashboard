# Desk dashboard

A deskside dashboard for a 2013 iPad Air (Safari 12, iOS 12.5.8). One Cloudflare
Worker serves a tiny vanilla client from `dist/` and a JSON API under `/api/*`;
the iPad only draws, the Worker does all upstream work and holds every token.

Live at **https://dashboard.nuxsh.workers.dev** (open once as `/?k=<DASH_KEY>`).

## Layout

```
worker/      Worker: router (index.ts), auth, cache, weather, todoist, spotify, calendar + ics parser, snapshot
client/      index.html, styles.css, app.ts + modules (vanilla TS → Safari 12)
scripts/     build.mjs: bundles client into one inlined dist/index.html, enforces 30 KB gzip budget
test/        Vitest unit tests for the Worker
```

## Develop

```sh
npm ci
cp .dev.vars.example .dev.vars   # set DASH_KEY (and later Spotify/Todoist secrets)
npm run dev                       # build client + wrangler dev on :8787
npm run watch                     # (second terminal) rebuild client on change
npm run check                     # typecheck + tests + build, same as CI
```

Open `http://localhost:8787/?k=<DASH_KEY>`.

## API

| Route | Auth | Notes |
| --- | --- | --- |
| `GET /api/health` | none | `{ ok, version }`, used by the deploy smoke test |
| `GET /api/snapshot` | key | Weather (10 min) + Todoist today, overdue and Inbox (15 s) + calendar agenda (5 min) + per-source status |
| `GET /api/now` | key | Spotify playback state; `state` is `off` / `login` / `idle` / `ok` |
| `POST /api/player/:action` | key | `play`, `pause`, `next`, `previous` |
| `POST /api/tasks/:id/close` | key | Complete a task |
| `POST /api/tasks` | key | Add a task `{ text }` using Todoist Quick Add syntax |
| `POST /api/log` | key | Client errors from the iPad → `npm run tail` |
| `GET /auth/spotify/login?k=` | key | One-time Spotify OAuth; callback at `/auth/spotify/callback` |

Auth is the `x-dash-key` header, or `?k=` where headers can't be set.

## Integrations setup

**Todoist:** Settings → Integrations → Developer → copy the API token, then
`npx wrangler secret put TODOIST_TOKEN`.

**Spotify:** create an app at developer.spotify.com (Web API). Redirect URIs:
`https://dashboard.nuxsh.workers.dev/auth/spotify/callback` and
`http://127.0.0.1:8787/auth/spotify/callback` (Spotify rejects `localhost`). Then
`npx wrangler secret put SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET`, and open
`https://dashboard.nuxsh.workers.dev/auth/spotify/login?k=<DASH_KEY>` once on a laptop.
Dev Mode apps need the owner on Premium (Feb 2026). Only player endpoints are
used, which stay open to Dev Mode.

**Calendars:** private ICS links (iCloud "Public Calendar", Google "Secret address")
go in the `ICS_URLS` secret, comma separated. To reuse the Quickshell agenda list:

```sh
python3 -c "import json,os;print(','.join(json.load(open(os.path.expanduser('~/.local/state/quickshell/agenda.json')))['sources']))" | npx wrangler secret put ICS_URLS
```

The Todoist filter, location, calendar look-ahead and cache times live in `worker/config.ts`.

## Deploy

Push to `main`. GitHub Actions runs typecheck, tests, build and a Wrangler dry
run on every PR and push; on `main` it then deploys with the commit SHA as
`VERSION` and waits until `/api/health` reports that SHA.

Repo secrets: `CLOUDFLARE_API_TOKEN` (Edit Cloudflare Workers template),
`CLOUDFLARE_ACCOUNT_ID`.

Worker secrets are managed outside CI and survive deploys:

```sh
npx wrangler secret put DASH_KEY
npx wrangler secret put SPOTIFY_CLIENT_ID      # step 3
npx wrangler secret put SPOTIFY_CLIENT_SECRET  # step 3
npx wrangler secret put TODOIST_TOKEN          # step 4
```

After changing bindings in `wrangler.jsonc` (or adding a secret to `.dev.vars`),
run `npm run types` and commit `worker/worker-configuration.d.ts`.

## Safari 12 rules

No framework. esbuild lowers syntax to `safari12` but does not polyfill APIs, so
avoid Pointer Events, flexbox `gap`, `aspect-ratio`, `clamp()`, `inset`, `:is()`,
ResizeObserver, `replaceAll`, Web Animations. Animate only `transform`/`opacity`;
no `filter`/`backdrop-filter`. Debug on device with a 3-finger tap.

## iPad setup

1. Open `https://dashboard.nuxsh.workers.dev/?k=<DASH_KEY>` in Safari → Share → Add to Home Screen.
2. Auto-Lock: Never; brightness ~40%; Do Not Disturb on.
3. Guided Access on; launch the home-screen app and triple-click Home.
4. Put the charger on a timer plug (old battery on constant charge can swell).
