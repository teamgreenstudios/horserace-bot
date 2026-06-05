/**
 * Make `.env.local` authoritative for the SERVER-side env — including over
 * variables already present in the shell/OS env.
 *
 * Next.js loads `.env.local` but does NOT override real environment variables,
 * and this machine has a global `DATABASE_URL` set for an unrelated Supabase
 * project. Without this override the app would silently talk to the wrong
 * database locally. In production there is no `.env.local`, so `override` finds
 * nothing to apply and the platform's configured env vars are used unchanged.
 *
 * Imported for its side effect at the top of `lib/db.ts`, which sits in the
 * import graph of both the page and the chat route — so process.env is corrected
 * before any DB or Anthropic client is constructed.
 */
import { config } from "dotenv";

config({ path: ".env.local", override: true });
