import { createClient } from "@supabase/supabase-js";
import { getSupabaseAdminEnv } from "./env";

/**
 * Service-role Supabase client — bypasses RLS, full DML.
 *
 * SERVER / SCRIPT USE ONLY. Used by the ingestion pipeline to write parsed rows.
 * Importing this into client code will leak the service-role key — don't.
 */
export function createAdminClient() {
  const { url, serviceKey } = getSupabaseAdminEnv();
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
