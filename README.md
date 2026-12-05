# Desk dashboard

A deskside dashboard for a 2013 iPad Air (Safari 12, iOS 12.5.8). One Cloudflare
Worker serves a tiny vanilla client from `dist/` and a JSON API under `/api/*`;
the iPad only draws, the Worker does all upstream work and holds every token.

Live at **https://dashboard.nuxsh.workers.dev** (open once as `/?k=<DASH_KEY>`).

## Layout

```
worker/      Worker: router (index.ts), auth, cache, weather, snapshot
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
| `GET /api/snapshot` | key | Weather (Open-Meteo); later tasks, events. Cached 60 s |
| `POST /api/log` | key | Client errors from the iPad → `npm run tail` / Workers Logs |

Auth is the `x-dash-key` header, or `?k=` for `<img src>` style requests.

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
