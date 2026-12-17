import { mkdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { env } from "../env.ts";
import * as schema from "./schema.ts";

export type Schema = typeof schema;
export type Db = PgDatabase<PgQueryResultHKT, Schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface Database {
  db: Db;
  kind: "pglite" | "postgres";
  close(): Promise<void>;
}

/**
 * Opens the database and brings its schema up to date.
 * Embedded Postgres (PGlite) when DATABASE_URL is unset, a Postgres server otherwise: same SQL, same migrations.
 */
export async function openDatabase(opts: { url?: string; dir?: string } = {}): Promise<Database> {
  const url = opts.url ?? env.databaseUrl;
  if (url) {
    const pool = new pg.Pool({
      connectionString: url,
      max: 10,
      // Without these a missing or sleeping database server makes every query wait forever.
      connectionTimeoutMillis: 15_000,
      idleTimeoutMillis: 30_000,
      keepAlive: true,
    });
    // Hosted Postgres drops idle connections now and then. Without a listener, that 'error' event
    // would crash the API; the pool simply opens a new connection for the next query.
    pool.on("error", (err) => console.warn(`Postgres dropped an idle connection: ${err.message}`));
    await waitForPostgres(pool, url);
    const db = drizzlePg({ client: pool, schema, casing: "snake_case" });
    await migratePg(db, { migrationsFolder: env.migrationsDir });
    return { db: db as unknown as Db, kind: "postgres", close: () => pool.end() };
  }
  const dir = opts.dir ?? env.pgliteDir;
  return openPglite(dir);
}

/** Waits up to two minutes for the Postgres server (it may still be waking up), then fails with a plain reason. */
async function waitForPostgres(pool: pg.Pool, url: string, timeoutMs = 120_000): Promise<void> {
  let host = "the database server";
  try {
    host = new URL(url).hostname; // never the password
  } catch {
    /* not a URL: keep the generic name */
  }
  const deadline = Date.now() + timeoutMs;
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query("select 1");
      if (attempt > 1) console.log(`Connected to Postgres at ${host}.`);
      return;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (Date.now() >= deadline) {
        await pool.end().catch(() => undefined);
        throw new Error(
          `Could not reach Postgres at ${host} (${reason}). Check DATABASE_URL and that the database still exists: ` +
            `on Render, a free Postgres database expires 30 days after it is created.`,
        );
      }
      console.warn(`Postgres at ${host} is not answering yet (attempt ${attempt}: ${reason}); retrying…`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

async function openPglite(dir: string): Promise<Database> {
  if (!dir.startsWith("memory://")) mkdirSync(dir, { recursive: true });
  const client = await PGlite.create(dir);
  const db = drizzlePglite({ client, schema, casing: "snake_case" });
  await migratePglite(db, { migrationsFolder: env.migrationsDir });
  return { db: db as unknown as Db, kind: "pglite", close: () => client.close() };
}
