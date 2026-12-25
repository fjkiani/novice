# DEPLOY_CHECKLIST.md — verified env-var handoff for Render + Vercel

Generated 2026-12-25 against the current `render.yaml` + `novice-web/vercel.json`.
Everything below was read from those two files this session — no invented vars.

## Local (docker compose)

```bash
cd novice_phase1/
docker compose up --build          # db -> migrate -> api + rooms -> web
# play: http://localhost:3000/house?childId=aaaaaaa1-0000-4000-8000-000000000001&name=Ada
```

| Var | Default in compose | To go live |
|---|---|---|
| `DATABASE_URL` | `postgresql://novice:novice@db:5432/novice` (service-internal) | managed Postgres connection string |
| `INTERNAL_SECRET` | `novice-local-secret` | generate (`openssl rand -hex 32`), SAME value on api + rooms + web |
| `STOCKFISH_PATH` | `/usr/games/stockfish` (distro binary in the image) | — |
| `OPENROUTER_API_KEY` | unset → LLM coaching DRY_RUN template fallback | export before `up` to enable live coaching |
| `USCHESS_API_KEY` | unset → `/parent` shows `BLOCKED_PENDING_USCHESS_API_KEY` | export before `up` to enable live ratings |
| `NEXT_PUBLIC_ROOMS_URL` | `http://localhost:2567` (build arg) | your public rooms URL (https/wss in prod) |
| `TURF_ZONE_ID` | `00000000-0000-4000-8000-000000000001` | keep — matches 002_park_zone.sql |

## Render (render.yaml — Blueprint deploy)

Point the Render dashboard "Blueprint" at the repo; it creates:

- `novice-postgres` (Managed Postgres 16, basic-256mb) — `DATABASE_URL` is injected automatically.
- `novice-api` (web, docker, `./fastapi/Dockerfile`, healthcheck `/healthz`)
- `novice-analyzer` (web, docker, 1 GB zero-torch ONNX worker)
- `novice-rooms` (web, docker, Colyseus)

Set in the dashboard (marked `sync: false` in render.yaml — deliberately NOT
committed, no secrets in the repo):

| Service | Var | Why |
|---|---|---|
| all | `INTERNAL_SECRET` | `generateValue: true` — Render generates it; verify identical across api/analyzer/rooms |
| api + analyzer | `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | production voice (unset = voice off, everything else works) |
| api + analyzer | `USCHESS_API_KEY` | US Chess v2; unset → honest DRY_RUN state in /parent |
| api + analyzer | `NOVICE_CONTACT_UA` | contact UA for Lichess/USCF calls |
| rooms | `TURF_ZONE_ID` | set to `00000000-0000-4000-8000-000000000001` |
| rooms | `FASTAPI_URL` | `https://novice-api.onrender.com` (pre-filled) |
| rooms | `FASTAPI_ANALYZE_URL` | `https://novice-analyzer.onrender.com` (pre-filled) |

Bryant Park note: `db/sql/002_park_zone.sql` now seeds BOTH turf zones
(`...0001` Washington Square, `...0002` Bryant) — apply migrations once against
the Render Postgres (one-shot job or psql) after first deploy.

## Vercel (novice-web/vercel.json)

- Framework Next.js, `npm install` + `next build` (pre-configured).
- `/api/*` responses `Cache-Control: no-store` (pre-configured).

Required project env vars (Vercel dashboard → Settings → Environment Variables):

| Var | Scope | Value |
|---|---|---|
| `NEXT_PUBLIC_ROOMS_URL` | Production + Preview | your public Colyseus URL (`wss://…` — CSP derivation preserves scheme) |
| `NEXT_PUBLIC_TURF_ZONE_ID` | Production | `00000000-0000-4000-8000-000000000001` |
| `NEXT_PUBLIC_BRYANT_TURF_ZONE_ID` | Production | `00000000-0000-4000-8000-000000000002` |
| `FASTAPI_URL` | Server-side | your Render `novice-api` URL |
| `INTERNAL_SECRET` | Server-side (Sensitive) | same generated value as Render |
| `LIVEKIT_URL` | Server-side | only if voice is enabled |

## Push-to-live sequence (once you supply a fresh GitHub PAT)

```bash
git init && git add -A && git commit -m "Novice: Phase 4A + 4B"
git remote add origin https://<PAT>@github.com/<you>/novice.git
git push -u origin main
# then: Render Blueprint -> point at repo; Vercel -> import repo + set env vars above
```
