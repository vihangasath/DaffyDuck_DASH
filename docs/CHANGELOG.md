# Changelog

Notable changes to DASH, newest first. All dates are 2026.

## 17 Dec: Deployment resilience
- **The API starts safely.** It opens its port before connecting to the database and answers `503 {"starting": true}` until it is ready, instead of leaving requests hanging. It retries Postgres for 2 minutes, then exits with a plain reason (including the hint that a free Render database expires after 30 days).
- **Postgres pool hardening.** A connection timeout, keep-alive, and an `error` listener, so a dropped idle connection no longer crashes the API.
- **Cold starts handled end to end.** Each app's `/api` proxy waits up to 120 s (the Next.js default of 30 s is shorter than a free-plan wake-up). The sign-in screens wake the API when they open, and retry for up to 2 minutes while showing that the server is waking up.
- **Deployment.** The expired free Render database was recreated through the Blueprint; it expires on 16 Jan 2027.
- **Docs.** The README was rewritten around the project, with architecture, sign-in and deployment diagrams and a troubleshooting table.

## 4 Oct: Sign-ins for every depot and branch, deployment, CI
- **Loaders and drivers per depot.** Kandy has its own `loader-kandy` and `driver-kandy`. A loader with no plan for their depot is told which dock they are waiting on.
- **Store managers sign in to their own branch.** The branch switcher is gone (migration `0004` drops `users.outlet_scope`). Every branch manager has a login, `store-` plus the branch id (for example `store-out010`). Existing databases get the new logins on their next start.
- **Deployed on Render** with a Blueprint ([`render.yaml`](../render.yaml)): Postgres 17, the API and both apps, built from `main`. The Dockerfile stage is chosen by `SERVICE`, and the apps reach the API by its public URL because free services can't receive private-network traffic.
- **CI** on GitHub Actions: typecheck, lint, unit and API tests, and a Docker fresh-clone end-to-end run on every push.
- **Fixes.** The API container runs Node directly, so `docker compose stop` ends it cleanly. The driver app saves a dead-zone entry before marking it logged, so closing the page mid-write no longer drops it. The staff seed no longer runs parallel queries inside one transaction. A signed bit shift that could put two branches on the same map spot was fixed.
- **Code review pass.** One shared sort hook (with screen-reader sort announcements), one day-count helper and one clock formatter; unused exports removed. Tests: 31 core, 31 API and 5 end-to-end specs.

## 3 Oct: Proof from the field and the loader phone app
- **Photos** from the loader (damage), the driver (proof of delivery, kept on the phone until there is signal) and the store (receipt), stored in the database and shown to dispatch.
- **Delivery codes.** A 6-digit code per order, readable only by the store and dispatch. The server checks the driver's entry on sync and warns dispatch if it is wrong or missing.
- **Location.** The driver phone's position rides on the 20-second heartbeat; dispatch sees each vehicle on a map.
- **Connectivity and sync log.** Every drop-out is recorded, and each sync checks that every record on the phone reached the database, re-sending any that didn't.
- **Live watch.** Every 30 s the API raises dwell alerts and sends stores late notices they can answer.
- **Store screens.** An "arriving in X min" countdown and itemised receipts with missing and damaged counts.
- **Deliveries page** for dispatch: code check, photos and receipt side by side.
- **Loader phone app** with Queue, Flags and More tabs, offline ticks and dark mode.
- **Cleanup.** Unused files removed; the driver and loader apps share their tab bar and controls; dark-theme tokens defined once. Fixed a sync reply that arrived after signal loss being logged as "back online".

## 1 Oct: Access scoping and robustness review
- **Each role reads only its own data.** `GET /api/ops/snapshot` now sends dispatchers everything, loaders their depot, drivers their vehicle and store managers their branch (`visibleTo` in `packages/core/src/ops.ts`).
- **Refused driver records are shown, not retried forever.** They move to **Not accepted** on the driver's Outbox with the server's reason. Records waiting for the loader to release the trip stay queued.
- **Synthetic seed.** A generated peak day (chilled demand about 17% over refrigerated capacity) lets a fresh clone boot, test and demo without any private data.
- **Blue-only palette** for DASH, checked for 4.5:1 text contrast in light and dark; an `on-primary` token fixes contrast on blue buttons in dark mode.
- **Docs.** An ER diagram and an access table in [`ARCHITECTURE.md`](ARCHITECTURE.md); sync rules in [`INTEGRATION.md`](INTEGRATION.md). `.dockerignore` keeps `.env`, docs and design files out of the image.

## 29 Sep: DASH branding and dark mode
- **DASH identity** with one `DashLogo` component across apps, layouts and manifests.
- **Driver dark mode** for dawn and night runs: dark palette, dimmed map tiles and a signature pad that adapts its stroke. Toggle in the header and on More, following the system preference.
- **Sign-in page.** A 50/50 desktop layout, and an automatic dark theme on phones.

## 28 Sep: Road disruption and resilience
- **Road disruption in planning.** Travel legs stretch by the day's road-condition index (`100 / index`); handling time is unchanged.
- **Error boundaries** (`error.tsx`, `global-error.tsx`) in both apps.
- **Fixes.** Number inputs keep their draft while focused; photo and CSV object URLs are released.

## 27 Sep: Waypoint People, the HR app
- **A separate product for HR** in `apps/admin`, with its own sign-in and look (a personnel file cabinet; see [`apps/admin/DESIGN.md`](../apps/admin/DESIGN.md)).
  - **Front desk:** the day's counts, licence renewals due, who is on leave and who can't sign in yet.
  - **Staff directory:** one folder per person in every job, with personal record, job and status, driving licence and sign-in access. Logins are issued, reset and turned off from the folder.
  - **Renewals**, **Sign-in access**, **Activity log** and **Settings**.
- **Rules.** Every login belongs to exactly one staff record. Marking someone as left turns off their login and ends their sessions, and a driver who leaves gives their vehicle back to dispatch. HR can't remove their own access or the last HR login.
- **Data.** A `staff` table linked from `users`, migrations `0001_people` and `0002_staff_synthetic`, and a synthetic staff seed labelled as such in the UI.
- **Operations app.** A **Network records** group in the dispatch console: Vehicles (with driver assignment), Branches, Depots, Products and the demo-day reset.
- **API.** `/api/admin` split into `/api/people` (HR) and `/api/network` (dispatch).

## 26 Sep: Full stack
- **Relational database.** Postgres (embedded PGlite in development, Postgres 17 in Docker) for master data, accounts, orders, plans, loading, deliveries, receipts and the audit log.
- **API** (`apps/api`, Hono + Drizzle) as the only writer. Business rules in `packages/core`, shared with the apps; role checks next to each rule; every write audited; live updates over Server-Sent Events; idempotent driver sync.
- **Real sign-in** with credentials issued by HR; each login lands on its own workspace.

## 25 Sep: Project start
- **Research.** Commercial dispatch systems (Onfleet, OptimoRoute, Routific, Locus, FarEye), offline-first PWA patterns, and the Sri Lankan festival and monsoon calendar.
- **Decisions.** Next.js and Postgres; an auto-planner the dispatcher can override; design and build in parallel.
- **Screen designs** in Figma, generated from the scripts in [`design/figma-build/`](../design/figma-build/): every role's screens plus the offline and degraded-network scenarios.
