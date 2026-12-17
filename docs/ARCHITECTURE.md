# Architecture

```mermaid
flowchart LR
  subgraph Browser
    WEB["apps/web (Next.js 16)\nDispatcher · Loader · Driver · Store"]
    ADM["apps/admin (Next.js 16)\nWaypoint People (HR)"]
    DEX["Driver phone\nIndexedDB outbox, cached run,\nphotos, connectivity log, location"]
  end
  WEB -- "/api/* (proxied)" --> API
  ADM -- "/api/* (proxied)" --> API
  WEB <--> DEX
  API["apps/api (Hono)\nauth · roles · business rules · audit · live events\nphotos · live watch every 30 s"] --> CORE["packages/core\nplanner · ops rules · contract"]
  API --> DB[("Postgres\nembedded PGlite in dev,\nPostgres 17 in Docker and on Render")]
  WEB -. drag-over checks .-> CORE
  API -. "MODEL_URL (optional)" .-> MOD["apps/models (Python)\nservice-time, late-risk and\ndemand-forecast models"]
```

- **One writer.** Only the API opens the database. Both front ends proxy `/api/*` to it (Next.js rewrites), so the browser only ever talks to its own origin: no CORS, and each app keeps its own sign-in.
- **Shared rules, one source.** `packages/core` holds the planner and every operational rule (`ops.ts`). The API runs them for real. The web app runs the planner locally only for instant "can I drop here?" feedback, and the API re-validates every move.
- **Relational storage, lossless.** The rules work on one in-memory state document. For each change the API computes the rows that differ and writes them in a single transaction, together with an audit row. A refused rule or a failed transaction leaves both the state and the database unchanged. On start-up the state is reloaded from the tables. The API tests check that the reloaded state is identical.
- **Reference data from the database.** Branches, vehicles, depots and products are master data that dispatchers edit under **Network records** in the operations app. The API hydrates `@waypoint/core` with them, and the web app re-hydrates from every snapshot, so an edit reaches the planner and every screen without code changes.
- **Accounts and sessions.** Passwords are hashed with scrypt. A session is an opaque bearer token, and only its SHA-256 is stored. The operations app keeps its token per browser tab (so several roles can run side by side), and Waypoint People keeps it across tabs. Every request re-reads the account, so disabling a user or reassigning a driver's vehicle takes effect immediately.
- **People are HR's, the network is dispatch's.** Waypoint People (`/api/people`, HR officers) keeps one staff record per employee and issues logins from it. Dispatchers own the network records (`/api/network`), including which driver runs which vehicle.
- **Authorisation next to the rule.** Each operation checks the caller's role and scope, for example: a loader only at their dock, a driver only for their assigned vehicle, a store manager only for their own branch. The acting name comes from the session, never from the request body.
- **Live updates.** The API publishes a `change` event over Server-Sent Events after every write, and every open screen refetches.
- **Prediction models are optional.** The API asks the model service (`apps/models`) for service-time, late-risk and demand-forecast predictions at start-up and after every plan change, and serves them with the reference data. `@waypoint/core` uses them for handling times, ETAs and late risk, and Capacity outlook uses them for forecast weeks. With no service, or no model file for a task, that task stays on its baseline. See [`INTEGRATION.md → Prediction service`](INTEGRATION.md#prediction-service).
- **Offline driver app.** Actions go to the IndexedDB outbox first. Sync is idempotent on the device's event UUID (`driver_events` table), and the cached run lets the app open with no signal. Delivery photos wait on the phone and upload before the records that list them. Each sync also carries the phone's location, its offline/online changes and a check that every record it holds reached the database; anything missing is sent again.
- **Live watch.** Every 30 seconds the API projects each released run from the latest driver record (`packages/core/src/live.ts`). It raises a dwell alert when a driver stays at a stop past its expected handling time plus 10 minutes, and tells a store when its stop is projected 5+ minutes past the window. The same projection gives the store its "arriving in X min" countdown.
- **Deployment.** `docker compose up --build` runs the stack anywhere. The deployed system is a Render Blueprint ([`render.yaml`](../render.yaml)): Postgres 17 and three web services built from the same Dockerfile, each picking its stage with `SERVICE`. On Render's free plan services can't receive private-network traffic, so the two apps proxy `/api/*` to the API's public HTTPS URL, set at build time. The API opens its port before it connects to the database and answers `503 starting` until it is ready, the proxies wait up to 120 s for a sleeping API, and the sign-in screens retry while it wakes. The free Postgres database expires 30 days after it is created; the README's [On Render](../README.md#on-render) section has the diagram and the recovery steps.
- **Proof of delivery.** Each order has a 6-digit delivery code that only the ordering store and dispatch can read; the server checks the code the driver entered when the record syncs. Photos (dock, doorstep, receipt) are stored in the database and served only to roles allowed to see that order.

## Data model

The main tables and how they connect (35 tables in all; the full column list is in `apps/api/src/db/schema.ts`, and the table groups are listed in [`INTEGRATION.md → Data model`](INTEGRATION.md#data-model)). Solid lines are foreign keys. Dashed lines link by id without a constraint, on purpose: a load list, its shortfalls and the raw device log must outlive later plan edits (a truck that has left keeps its load even if dispatch moves a stop).

```mermaid
erDiagram
  depots ||--o{ outlets : serves
  depots ||--o{ vehicles : "home depot"
  depots ||--o{ drivers : employs
  vehicles |o--o| drivers : "assigned to"
  depots ||--o{ district_travel : "travel times"
  outlets ||--o| service_history : "14-day strip"

  depots ||--o{ staff : employs
  staff |o--o| drivers : "driver record"
  staff |o--o| users : "login"
  users ||--o{ sessions : "hashed tokens"

  outlets ||--o{ orders : places
  orders ||--o{ order_lines : "SKU lines"
  depots ||--|| ops_days : "16:00 cutoff"
  depots ||--o| plans : "current plan"
  plans ||--o{ trips : contains
  vehicles ||--o{ trips : runs
  trips ||--o{ trip_stops : "stop sequence"
  orders ||--o| trip_stops : "served on"
  plans ||--o{ plan_deferrals : defers
  orders ||--o| plan_deferrals : "deferred with reason"
  trips ||..|| loads : "load list"
  loads ||--o{ load_lines : "line per order and SKU"
  loads ||..o{ shortfalls : flags
  orders ||--o{ shortfalls : "short item"
  orders ||--o| stop_records : "arrival, POD, problem"
  stop_records ||..o{ driver_events : "idempotent device records"
  orders ||--o| receipts : "store confirmation"
  orders ||--o{ photos : "dock, doorstep, receipt"
  vehicles ||--o| driver_sync : "last seen, position, sync check"
  vehicles ||--o{ driver_connectivity : "offline / online log"
  outlets ||--o{ notices : "deferral, late, delivered"
  depots ||--o{ exceptions : "dispatcher alerts"
  outlets ||--o{ deferral_log : "fairness history"

  orders {
    text id PK
    text outlet_id FK
    text depot_id
    text brand
    text temp "chilled | ambient"
    float weight_kg
    float volume_m3
    text for_date "date or next-run"
    text confirm_code "6-digit delivery code"
  }
  plans {
    text depot_id PK
    int version
    text status "draft | published"
  }
  trips {
    text id PK
    text vehicle_id FK
    int trip_no "1 or 2"
    text brand
    text district
  }
  stop_records {
    text order_id PK
    text vehicle_id FK
    text arrived_at
    text delivered_at
    jsonb pod
  }
  driver_events {
    text id PK "device UUID"
    text vehicle_id
    text order_id
    jsonb payload
  }
  photos {
    text id PK "made on the phone"
    text kind "shortfall | pod | receipt"
    text order_id FK
    bytea data
  }
```

Reference data the planner reads but nothing points at: `products`, `service_allowance`, `calendar_days`, `road_conditions`, `weekly_volume` and `app_meta`. `audit_log` records every write with the acting user, role and the rows it changed.

## Who can read what

`GET /api/ops/snapshot` returns a slice of the operational state per role (`visibleTo` in `packages/core/src/ops.ts`):

| Role | Receives |
|---|---|
| Dispatcher | Everything, for both depots |
| Loader | Their depot's plan, orders, load lists and shortfalls |
| Driver | Their vehicle's trips, orders, load lists, stop records and sync status |
| Store manager | Their own branch's orders, notices, receipts and stop records. Other orders on the same vehicle's trips stay so ETAs and the arrival countdown can be computed, without their line items, codes or anything signed |
