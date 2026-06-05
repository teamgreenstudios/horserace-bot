-- Migration 0002 — harden public.set_updated_at()
--
-- 0001 created public.set_updated_at() as SECURITY DEFINER (with search_path = '').
-- Postgres grants EXECUTE on new functions to PUBLIC by default, which a Supabase
-- security advisor flags for SECURITY DEFINER functions (any role could invoke it
-- directly). Revoke that default grant. The updated_at trigger still fires — a
-- trigger runs its function via the trigger mechanism as the table owner, not via
-- a caller's EXECUTE privilege — and the ingestion service-role keeps an explicit
-- grant for clarity.
--
-- Reconstructed from the live DB (function ACL: {postgres=X, service_role=X};
-- PUBLIC's default EXECUTE removed). Applied as migration version
-- 20260605005120 / 0002_harden_set_updated_at.

revoke execute on function public.set_updated_at() from public;
grant execute on function public.set_updated_at() to service_role;
