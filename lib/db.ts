import "./server-env";
import { Pool } from "pg";

/**
 * App-side Postgres pool (read path for the chatbot).
 *
 * The chat tools query the parsed race data over a direct Postgres connection
 * (`DATABASE_URL`, the Supabase session pooler) rather than supabase-js, because
 * one tool (`run_readonly_sql`) needs to run arbitrary guarded SELECTs that
 * PostgREST can't express. A single shared pool is reused across requests and
 * survives dev hot-reloads (stored on globalThis) so we don't exhaust pooler
 * connections.
 */
declare global {
  var __horseracePool: Pool | undefined;
}

export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL not set — add it to .env.local.");
  }
  if (!globalThis.__horseracePool) {
    const ssl =
      connectionString.includes("localhost") || connectionString.includes("127.0.0.1")
        ? undefined
        : { rejectUnauthorized: false };
    globalThis.__horseracePool = new Pool({
      connectionString,
      ssl,
      max: 4,
      idleTimeoutMillis: 30_000,
      // App queries are reads; keep them snappy.
      statement_timeout: 8_000,
    });
  }
  return globalThis.__horseracePool;
}
