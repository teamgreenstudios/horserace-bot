/**
 * Loads env for the ingestion CLI. `.env.local` is the project's source of truth
 * and must WIN — including over variables already set in the shell/OS env. That
 * matters here because a global `DATABASE_URL` (for an unrelated Supabase project)
 * can be present in the environment; without `override`, dotenv would keep it and
 * the ingest would silently talk to the wrong database. Load `.env.local` with
 * override, then fill any remaining gaps from `.env`.
 * Import this before anything that reads process.env.
 */
import { config } from "dotenv";

config({ path: ".env.local", override: true });
config();
