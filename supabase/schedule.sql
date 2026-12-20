-- Scheduled jobs. NOT a migration: it needs your project URL and service-role key, which must never be committed.
-- Run once in the Supabase SQL editor after deploying the Edge Functions. Requires the pg_cron and pg_net extensions
-- (Dashboard -> Database -> Extensions).
--
-- 1. Hourly: lift expired timed suspensions (also scheduled by 0002 when pg_cron is present).
-- 2. Every 10 minutes: sweep payouts that are payable but unsent (e.g. the practitioner had no payout account at
--    checkout and added one later, or a transient provider error). The function is idempotent per shift.

select cron.schedule('lift-expired-suspensions', '0 * * * *', 'select public.lift_expired_suspensions()');

select cron.schedule(
  'sweep-payouts',
  '*/10 * * * *',
  $$
  select net.http_post(
    url     := 'https://<PROJECT_REF>.supabase.co/functions/v1/process-payouts',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer <SERVICE_ROLE_KEY>'),
    body    := '{}'::jsonb
  );
  $$
);
