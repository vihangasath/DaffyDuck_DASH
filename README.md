# DASH: delivery planning and dispatch

DASH runs a retail delivery day from end to end, **ordering → planning → loading → delivery → receipt**, for a company with three brands (Fresh, Style and Tech) sharing one fleet from two depots.

- **Dispatchers** auto-plan the day within hard operating rules, adjust the plan by drag and drop, and see why every order was deferred.
- **Loaders and drivers** use installable phone apps that keep working with no signal and sync when it returns.
- **Store managers** order, follow deliveries live, give the driver a delivery code and confirm what arrived.
- **HR** manages staff and their logins in a separate app, Waypoint People.

**Live demo:** [operations app](https://daffyduck-dash.onrender.com) · [Waypoint People (HR)](https://daffyduck-people.onrender.com) · [demo video](https://youtu.be/NtV_pmNhU5s). It runs on Render's free plan: the first visit after 15 idle minutes takes about a minute while the services wake.

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Demo accounts](#demo-accounts)
- [Configuration](#configuration)
- [Testing](#testing)
- [Deployment](#deployment)
- [Project structure](#project-structure)
- [Further documentation](#further-documentation)

## Features

| Role | App | What they can do |
|---|---|---|
| **Dispatcher** | Dispatch console (desktop) | Close orders at the 16:00 cutoff and auto-plan; drag stops between trips, with every move checked against the rules; see each deferral's reason and a suggested fix; publish to loaders, drivers and stores; track vehicles live (late risk, no signal, dwell alerts, map); resolve dock shortfalls; review proof of delivery; plan capacity weeks ahead; edit vehicles, branches, depots and products |
| **Loader** | Phone app | Trips in departure order; a last-stop-first loading checklist that works offline; flag missing or damaged items with photos; release or hold a vehicle |
| **Driver** | Phone app, dark mode | Run on a map; arrival; proof of delivery with the store's 6-digit code, signature, receiver's name and photos; failed stops; works in dead zones and syncs on reconnect; shares location with dispatch |
| **Store manager** | Responsive web | Place orders; follow each one with an "arriving in X min" countdown; answer late-delivery notices; confirm receipt with missing and damaged counts |
| **HR officer** | Waypoint People | Staff records; driving-licence renewals; issue, disable and reset logins; activity log |

**Planning engine.** Hard rules are never broken: one brand and one district per trip; refrigerated vehicles for chilled orders and vans for van-only outlets; home depot only; weight and volume limits; at most two trips per vehicle; trip-time limits (Fresh 270 min, Style and Tech 480 min); delivery windows; the weekly fuel quota. Scarce vehicles are allocated first, and outlets skipped yesterday go first within each group. The engine then fills the trip that serves the most priority per vehicle-minute. A deferred order shows the rule that blocked it. The server re-checks every manual move.

**Offline and recovery.**
- **Saved on the phone first:** driver actions go to an IndexedDB outbox and sync in order, with their original times. Each record carries a device-made id, so a retry never creates a duplicate.
- **Nothing lost silently:** records the server refuses go to a *Not accepted* list with the reason. Each sync checks that every sent record reached the database and re-sends any that didn't.
- **Opens with no signal:** a service worker keeps the phone apps working offline.
- **Dispatch can tell the difference:** it sees a *No signal* status instead of a falsely late vehicle.

## Tech stack

| Layer | Technology |
|---|---|
| Front ends | Next.js 16, React 19, Tailwind CSS 4, TanStack Query, Zustand, Dexie (IndexedDB), Leaflet with OpenStreetMap, dnd-kit |
| API | Node.js 24, Hono, Drizzle ORM, Zod; scrypt-hashed passwords and opaque bearer sessions; Server-Sent Events |
| Database | PostgreSQL 17, or embedded PGlite for local development |
| Shared code | TypeScript monorepo (npm workspaces): `packages/core` (domain, planner, rules, API contract) and `packages/ui` (design system) |
| Testing | Vitest (unit and API over HTTP), Playwright (end-to-end, including throttled and offline networks) |
| Delivery | Docker, Docker Compose, GitHub Actions CI, Render Blueprint |
| Optional | Python model service for service-time, late-risk and demand predictions |

## Architecture

```mermaid
flowchart TB
  subgraph Devices["People and their devices"]
    DSP["Dispatcher<br/>desktop browser"]
    STO["Store manager<br/>any screen"]
    PH["Loader and driver phones<br/>installable, offline-first"]
    HR["HR officer<br/>desktop browser"]
  end

  subgraph Front["Front ends: Next.js 16, each on its own origin"]
    WEB["apps/web · DASH operations<br/>dispatcher console · loader app · driver app · store screens"]
    ADM["apps/admin · Waypoint People<br/>staff directory · renewals · logins · activity log"]
  end

  subgraph Phone["On the phone"]
    SW["Service worker<br/>app shell offline"]
    IDB[("IndexedDB<br/>outbox · cached run · photos<br/>connectivity log")]
  end

  subgraph Back["Back end"]
    API["apps/api · Hono + Drizzle<br/>auth and sessions · role-scoped reads<br/>business rules · audit log · photos<br/>SSE live events · live watch every 30 s"]
    CORE["packages/core<br/>planner · ops rules · live projection<br/>API contract"]
    MOD["apps/models · Python, optional<br/>service time · late risk · demand"]
  end

  DB[("Postgres 17<br/>35 tables · PGlite when run locally")]

  DSP & STO & PH --> WEB
  HR --> ADM
  PH --- SW & IDB
  WEB -- "/api/* proxied, same origin<br/>bearer token" --> API
  ADM -- "/api/* proxied, same origin<br/>bearer token" --> API
  API -- "server-sent events: change" --> WEB
  API --> CORE
  WEB -. "instant drag-and-drop checks" .-> CORE
  API -- "one writer, one transaction per change" --> DB
  API -. "MODEL_URL when set" .-> MOD
```

- **One writer.** Only the API opens the database. Each app proxies `/api/*` to it from its own origin, so there is no CORS and each app keeps its own sign-in.
- **One set of rules.** `packages/core` holds the planner and every business rule. The API enforces them; the web app runs the planner only for instant drag-and-drop feedback.
- **Transactional and audited.** Each change is written in one transaction together with an audit row. The database has 35 tables; the data model is in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
- **Scoped access.** A loader sees their depot, a driver their vehicle and a store manager their branch. The acting user always comes from the session.
- **Live.** Every write publishes a change event and open screens refetch.
- **Starts safely.** The API opens its port before connecting to the database and answers `503 starting` until it is ready. It retries the database for 2 minutes, then exits with the reason.

Signing in, including when the API is asleep on a free host:

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant W as apps/web (Next.js)
  participant A as apps/api
  participant D as Postgres
  B->>W: open sign-in page
  B->>W: GET /api/health (wakes the API)
  W->>A: proxied
  Note over A: asleep: Render starts it,<br/>the port opens at once
  A-->>W: 503 starting (until the database is ready)
  A->>D: connect, migrate, seed if empty
  B->>W: POST /api/auth/login
  W->>A: proxied (waits up to 120 s)
  alt still starting
    A-->>B: 503 starting
    Note over B: "The DASH server is waking up",<br/>retry every 3 s for up to 2 min
  else ready
    A->>D: check password, create session, audit row
    A-->>B: 200 token + user
    Note over B: token kept per tab,<br/>straight to the role's home screen
  end
```

## Getting started

### Docker (Postgres 17)

```bash
git clone https://github.com/vihangasath/DaffyDuck_DASH.git
cd DaffyDuck_DASH
docker compose up --build
```

| Service | URL |
|---|---|
| Operations app | http://localhost:3000 |
| Waypoint People (HR) | http://localhost:3001 |
| API (health check at `/api/health`) | http://localhost:4000 |

The API applies migrations and seeds the database on first start. Later starts keep the data.

### Local development (Node 22.18 or later)

```bash
npm install
npm run dev
```

This starts the same three apps on the same ports, using an embedded Postgres (PGlite) stored in `.data/pglite`. `npm run db:reset` deletes it, so the next start builds a fresh database. Set `DATABASE_URL` to use a Postgres server instead.

**Seed data.** Without a `data/` folder the stack boots on a generated synthetic demo day: Thursday 18 Dec 2025, 160 orders across two depots, with chilled demand above refrigerated capacity. To restart the day, sign in as `dispatcher` and use **Network records → Demo day → Reset**.

## Demo accounts

The password for every seeded account is **`waypoint`**.

| App | Username | Lands on |
|---|---|---|
| Operations | `dispatcher` | Dispatch console, Peliyagoda depot (Kandy one click away) |
| Operations | `loader` · `loader-kandy` | Dock queue for their depot (phone layout) |
| Operations | `driver` · `driver-kandy` | Driver app for their assigned vehicle (phone layout) |
| Operations | `store` | Branch OUT007 Rajagiriya |
| Operations | `store-out001` … `store-out120` | That branch (e.g. `store-out010` is OUT010) |
| Waypoint People | `admin` | HR front desk |

The operations app keeps a separate sign-in per browser tab, so you can run several roles side by side and watch changes appear live.

## Configuration

Every setting has a default. Docker reads them from `.env` (see [`.env.example`](.env.example)); `npm run dev` reads them from the shell.

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | unset, so embedded PGlite | Postgres connection string for the API |
| `PGLITE_DIR` | `.data/pglite` | Embedded database location in development |
| `PORT` / `API_PORT` | `4000` | API port |
| `WEB_PORT` · `ADMIN_PORT` | `3000` · `3001` | Host ports in Docker |
| `POSTGRES_PASSWORD` | `waypoint` | Postgres password in Docker |
| `SESSION_HOURS` | `12` | Sign-in lifetime |
| `ADMIN_URL` | `http://localhost:3001` | Where the operations app sends HR accounts |
| `API_URL` | `http://api:4000` | Build-time target of each app's `/api` proxy |
| `SERVICE` | `admin` | Dockerfile stage to build (`api`, `web`, `admin`) on hosts without a build-target setting |
| `MODEL_URL` · `MODEL_TIMEOUT_MS` | unset · `5000` | Optional prediction service; built-in baselines are used without it |

## Testing

| Command | What it covers |
|---|---|
| `npm test` | Domain, planner and live-projection unit tests, and API tests over HTTP (auth, role scoping, the full delivery flow, idempotent sync, photos, audit trail) |
| `npm run typecheck` · `npm run lint` | All workspaces |
| `npm run e2e` | Playwright against a running stack: all roles end to end, the driver app on slow and cut-off connections, and the loader app offline |
| `npm run check:fresh` | Fresh clone, then `docker compose up --build`, then the end-to-end suite |

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs all of these on every push and pull request.

## Deployment

### On Render

[`render.yaml`](render.yaml) is a Render Blueprint (**New → Blueprint** in the dashboard). It creates the database and three Docker services from `main`, and every push to `main` redeploys them.

| Resource | URL | Health check | Key settings |
|---|---|---|---|
| `daffyduck-dash` | https://daffyduck-dash.onrender.com | `/` | `SERVICE=web`, `API_URL` |
| `daffyduck-people` | https://daffyduck-people.onrender.com | `/` | `SERVICE=admin`, `API_URL` |
| `daffyduck-dash-api` | https://daffyduck-dash-api.onrender.com | `/api/health` | `SERVICE=api`, `DATABASE_URL`, `ADMIN_URL` |
| `daffyduck-dash-db` | internal only | none | Postgres 17, free plan |

```mermaid
flowchart LR
  U["Browser or phone"] -->|HTTPS| EDGE["Render edge<br/>TLS, onrender.com"]
  EDGE --> WEB["daffyduck-dash<br/>Next.js standalone server"]
  EDGE --> ADM["daffyduck-people<br/>Next.js standalone server"]
  WEB -->|"/api/* rewrite proxy<br/>waits up to 120 s"| PUB["https://daffyduck-dash-api.onrender.com"]
  ADM -->|"/api/* rewrite proxy<br/>waits up to 120 s"| PUB
  PUB --> API["daffyduck-dash-api<br/>Node 24 + Hono"]
  API -->|"DATABASE_URL<br/>private network"| DB[("daffyduck-dash-db<br/>Postgres 17, free")]
```

- **Public URL between services:** free web services can't receive private-network traffic, so the apps proxy to the API's public URL. `API_URL` is fixed at build time: after changing it, use **Clear build cache & deploy**.
- **Cold starts:** free services sleep after 15 idle minutes and take 50–90 s to wake. Opening a sign-in page wakes the API, the proxies wait up to 120 s, and sign-in retries for up to 2 minutes while telling the user the server is waking up.
- **Free database expiry:** Render deletes a free Postgres database 30 days after it is created. The current one expires on **16 Jan 2027**. Upgrade it to a paid plan to avoid this.

### If the deployed site won’t sign you in

Check the API first: `curl -i https://daffyduck-dash-api.onrender.com/api/health`

| Symptom | Cause | Fix |
|---|---|---|
| *"The DASH server is waking up"* | Services were asleep | Wait; sign-in completes by itself |
| `503 {"starting": true}` | API is connecting to or seeding the database | Wait a minute |
| *"Can’t reach the DASH server"*; the API shows **Failed service**; its logs show `ENOTFOUND dpg-…` | The free database was deleted | **Blueprints → DaffyDuck_DASH → Manual sync → Approve.** This recreates the database and relinks `DATABASE_URL`. The API reseeds it in about 3 minutes, and earlier data is lost |
| App `/api` calls return `500` while the API is healthy | Wrong `API_URL` at build time | Fix `API_URL`, then **Clear build cache & deploy** |

## Project structure

```
apps/api/        API: Hono + Drizzle, migrations (drizzle/), auth, rules, photos, live events
apps/web/        Operations app: dispatcher console, loader and driver phone apps, store screens
apps/admin/      Waypoint People, the HR app
apps/models/     Optional Python prediction service
packages/core/   Domain model, planner, business rules, live projection, API contract (with tests)
packages/ui/     Shared design tokens and UI kit
e2e/             Playwright end-to-end tests
scripts/         Seed generation and the fresh-clone check
Dockerfile       One multi-stage image for the API and both apps (docker-compose.yml runs the stack)
render.yaml      Render Blueprint
```

## Further documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): component diagram, data model (ER diagram) and access rules
- [`docs/INTEGRATION.md`](docs/INTEGRATION.md): API endpoints, sync protocol and the prediction-service contract
- [`docs/CHANGELOG.md`](docs/CHANGELOG.md): what changed and when
