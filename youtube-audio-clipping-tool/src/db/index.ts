import path from "node:path";
import fs from "node:fs";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import { DDL, DDL_UPGRADES } from "./migrate";

/**
 * Database entry point.
 *
 * - When DATABASE_URL is set we use a regular Postgres connection pool.
 * - Otherwise we fall back to an embedded PGlite database stored under
 *   `.data/pg` so the app works out of the box on a single machine without
 *   provisioning a separate Postgres server. The embedded store persists to
 *   disk and survives restarts.
 */

export type Database = NodePgDatabase<typeof schema>;

const globalForDb = globalThis as typeof globalThis & {
  __ytclipDb?: Database;
  __ytclipDbReady?: Promise<void>;
};

function createEmbedded(): Database {
  // PGlite is imported lazily so production deployments that set
  // DATABASE_URL never load the WASM bundle.
  const { PGlite } = require("@electric-sql/pglite") as typeof import("@electric-sql/pglite");
  const { drizzle } = require("drizzle-orm/pglite") as typeof import("drizzle-orm/pglite");
  const dataDir = path.join(process.cwd(), ".data", "pg");
  fs.mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  return drizzle(client, { schema }) as unknown as Database;
}

function createPool(): Database {
  const { Pool } = require("pg") as typeof import("pg");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  return drizzlePg(pool, { schema });
}

async function applySchema(db: Database): Promise<void> {
  for (const statement of [...DDL, ...DDL_UPGRADES]) {
    await db.execute(statement as never);
  }
}

function init(): Database {
  if (globalForDb.__ytclipDb) return globalForDb.__ytclipDb;
  const instance = process.env.DATABASE_URL ? createPool() : createEmbedded();
  const ready = applySchema(instance).catch((err) => {
    console.error("[db] schema bootstrap failed:", err);
  });
  globalForDb.__ytclipDbReady = ready;
  globalForDb.__ytclipDb = instance;
  return instance;
}

export const db: Database = init();

/** Await the schema bootstrap. Safe to call anywhere; resolves once tables exist. */
export async function dbReady(): Promise<void> {
  await globalForDb.__ytclipDbReady;
}
