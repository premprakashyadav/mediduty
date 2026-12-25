-- 0003: explicit table privileges.
--
-- Newer Supabase projects no longer hand out table privileges to the API roles automatically, so a table without an
-- explicit GRANT fails with "permission denied for table ..." (HTTP 403) before row level security is even consulted.
-- This migration grants exactly what the app needs. Row level security (0001/0002) still decides WHICH rows are visible,
-- and the column-level revokes made earlier (no client writes to shifts/payments/profiles columns etc.) are unchanged.
-- Safe to run more than once.

grant usage on schema public to anon, authenticated, service_role;

-- Backend (Edge Functions use the service role; it bypasses RLS but still needs privileges).
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Signed-in users: read-only on tables (RLS limits the rows), plus the few writes the app performs directly.
grant select on
  public.profiles, public.credentials,
  public.shifts, public.payments, public.pricing_config, public.audit_log,
  public.app_settings, public.payout_accounts, public.hospital_wallets, public.wallet_transactions,
  public.shift_ratings, public.reliability_events, public.notifications
to authenticated;

grant insert on public.credentials to authenticated;                       -- policy limits this to safe kinds / own rows
grant update (full_name, phone) on public.profiles to authenticated;
grant update (city, address, availability_radius_km, specialties) on public.profiles to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Views (re-stated so this file is complete on its own).
grant select on
  public.v_practitioner_shifts, public.v_hospital_shifts, public.v_admin_shifts, public.v_open_shifts,
  public.v_audit_log, public.v_credential_queue
to authenticated;

-- Anonymous visitors get nothing in the public schema.
revoke all on all tables in schema public from anon;
