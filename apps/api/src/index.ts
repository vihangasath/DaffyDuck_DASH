import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { boot } from "./boot.ts";
import { env } from "./env.ts";
import { refreshPredictions } from "./models.ts";
import { startWatch } from "./monitor.ts";

// Open the port first, then boot. Hosts that sleep idle services (Render's free plan) start routing
// requests as soon as the port is bound: until the database is ready every request gets a clear
// 503 "starting up" (the sign-in screens retry it) instead of hanging until the proxy gives up.
let app: ReturnType<typeof createApp> | null = null;
const starting = () =>
  Response.json(
    { error: "The DASH server is starting up. Try again in a moment.", starting: true },
    { status: 503, headers: { "retry-after": "5", "cache-control": "no-store" } },
  );

const server = serve({ fetch: (req, ...rest) => (app ? app.fetch(req, ...rest) : starting()), port: env.port }, (info) => {
  console.log(`Waypoint API listening on http://localhost:${info.port} · starting up…`);
});

let stopWatch = () => {};
let closeDb = async () => {};
const stop = async () => {
  stopWatch();
  server.close();
  await closeDb();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

try {
  const { database, svc, seeded } = await boot();
  closeDb = () => database.close();
  app = createApp(svc);
  // Dwell alerts and late notices need no user action, so the API watches the live runs itself.
  stopWatch = startWatch(svc);
  // Datathon predictions, when a model service is configured (MODEL_URL); baselines until it answers.
  if (env.modelUrl) {
    console.log(`Model service: ${env.modelUrl}`);
    void refreshPredictions(svc);
  }
  const where = database.kind === "pglite" ? `embedded Postgres at ${env.pgliteDir}` : "Postgres server";
  console.log(`Waypoint API ready · ${where}${seeded ? " · seeded with demo data" : ""}`);
} catch (err) {
  // Exit so the host shows the failure and restarts the service, rather than answering 503 forever.
  console.error("Waypoint API could not start:", err instanceof Error ? err.message : err);
  server.close();
  process.exit(1);
}
