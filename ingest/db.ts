import { Pool } from "pg";

/**
 * Postgres connection pool for the ingestion writer.
 *
 * Uses DATABASE_URL — a direct Postgres connection string. For Supabase, use the
 * connection string from Project Settings → Database (the direct/session pooler
 * connection, with the service-role credentials). For local dev, point it at any
 * Postgres. Raw SQL is used (rather than supabase-js) because ingestion does bulk
 * inserts where a direct connection is simpler and faster.
 */
export function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL not set. Add the Postgres connection string to .env.local — " +
        "see .env.local.example.",
    );
  }
  // Supabase requires TLS; allow self-signed in case of pooler certs.
  const ssl =
    connectionString.includes("localhost") || connectionString.includes("127.0.0.1")
      ? undefined
      : { rejectUnauthorized: false };
  return new Pool({ connectionString, ssl });
}
