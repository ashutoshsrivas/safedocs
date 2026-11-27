import "server-only";
import path from "node:path";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { env } from "@/server/env";
import { logger } from "@/server/logger";
import * as schema from "./schema";

type Db = NodePgDatabase<typeof schema>;

type DbState = { pool: Pool; db: Db };

const globalForDb = globalThis as unknown as { __safedocsDb?: DbState };

function create(): DbState {
  const config = env();
  const pool = new Pool({
    connectionString: config.DATABASE_URL,
    max: config.DATABASE_POOL_MAX,
    ssl: config.DATABASE_SSL ? { rejectUnauthorized: true } : undefined,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: "safedocs-web",
  });
  pool.on("error", (err) => logger.error("postgres pool error", { err }));
  return { pool, db: drizzle(pool, { schema }) };
}

function state(): DbState {
  globalForDb.__safedocsDb ??= create();
  return globalForDb.__safedocsDb;
}

/** Lazily-initialised Drizzle client (one pool per process, survives dev hot reloads). */
export const db: Db = new Proxy({} as Db, {
  get(_target, prop, receiver) {
    return Reflect.get(state().db, prop, receiver);
  },
});

export function pool(): Pool {
  return state().pool;
}

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const MIGRATION_LOCK = 724_201_001;

/** Apply pending SQL migrations from ./drizzle, guarded by an advisory lock so only one instance migrates. */
export async function runMigrations(): Promise<void> {
  const client = await pool().connect();
  try {
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK]);
    const migrationsFolder = path.join(process.cwd(), "drizzle");
    await migrate(drizzle(client, { schema }), { migrationsFolder });
    logger.info("database migrations applied", { migrationsFolder });
  } finally {
    await client.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => undefined);
    client.release();
  }
}

export { schema };
