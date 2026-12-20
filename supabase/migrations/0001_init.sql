-- =====================================================================
-- MediDuty — initial schema
-- Postgres 15+ (Supabase). Run with `supabase db push` or paste into the SQL editor.
--
-- Security model in one paragraph:
--   * Every table has RLS enabled.
--   * `shifts` and `payments` hold BOTH the practitioner payout and the hospital billed amount, so they are
--     readable by admins only. Practitioners and hospitals read through audience-specific views that simply do
--     not contain the other side's money columns (RLS cannot hide columns; views can).
--   * Identity credentials (council / Aadhaar / PAN / GSTIN) can only be created by the verify-credential Edge
--     Function (service role). Clients may only add documents, selfies and an emergency contact.
--   * Suspension / reinstatement / credential review are SECURITY DEFINER functions that check is_admin().
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- enums
create type public.user_role as enum ('DOCTOR','NURSE','PHARMACIST','WARD_BOY','HOSPITAL','ADMIN');
create type public.account_status as enum ('ACTIVE','SUSPENDED');
create type public.verification_status as enum ('NOT_STARTED','IN_PROGRESS','PENDING_REVIEW','VERIFIED','REJECTED');
create type public.credential_kind as enum (
  'COUNCIL_REGISTRATION','DEGREE','AADHAAR','PAN','SELFIE','POLICE_CLEARANCE','GDA_BLS','EMERGENCY_CONTACT',
  'ESTABLISHMENT_LICENSE','GSTIN','SIGNATORY_LETTER'
);
create type public.credential_status as enum ('SUBMITTED','VERIFIED','NEEDS_MANUAL_REVIEW','REJECTED','EXPIRED');
create type public.shift_status as enum ('OPEN','CONFIRMED','IN_PROGRESS','COMPLETED','CANCELLED','NO_SHOW');
create type public.practitioner_payment_status as enum
  ('ESCROW_FUNDED','PENDING_CHECKOUT','PROCESSING_PAYOUT','PAID_SAME_DAY','ON_HOLD_DISPUTE');
create type public.hospital_payment_status as enum
  ('UNPAID_DRAFT','ESCROW_LOCKED','RELEASED_TO_STAFF','REFUNDED_CANCELLED');

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id                  uuid primary key references auth.users(id) on delete cascade,
  role                public.user_role not null,
  full_name           text not null default '',
  email               text,
  phone               text,
  account_status      public.account_status not null default 'ACTIVE',
  suspension_reason   text,
  suspended_at        timestamptz,
  suspended_until     timestamptz,              -- NULL while SUSPENDED = permanent blacklist
  verification_status public.verification_status not null default 'NOT_STARTED',
  reliability_score   integer not null default 80 check (reliability_score between 0 and 100),
  created_at          timestamptz not null default now()
);
create index profiles_role_idx on public.profiles (role);

-- Profile rows are created from signup metadata. ADMIN can never be self-assigned: admins are provisioned
-- manually (see README). A missing/invalid role creates no profile, so the user cannot get past the auth guard.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.user_role;
begin
  begin
    r := (new.raw_user_meta_data ->> 'role')::public.user_role;
  exception when others then
    r := null;
  end;
  if r is null or r = 'ADMIN' then
    return new;
  end if;
  insert into public.profiles (id, role, full_name, email, phone)
  values (new.id, r, coalesce(new.raw_user_meta_data ->> 'full_name', ''), new.email, new.phone);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- helpers
create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'ADMIN');
$$;

-- True when the caller has a profile and is not currently suspended. A timed suspension whose end has passed
-- no longer blocks, even before lift_expired_suspensions() has run.
create function public.account_is_active() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.account_status = 'ACTIVE' or (p.suspended_until is not null and p.suspended_until <= now()))
  );
$$;

-- ---------------------------------------------------------------- credentials
create table public.credentials (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles(id) on delete cascade,
  kind              public.credential_kind not null,
  status            public.credential_status not null default 'SUBMITTED',
  identifier        text,          -- council reg. no. / GSTIN (public registry ids); Aadhaar & PAN are stored masked (last 4) only
  issuing_body      text,
  registration_year integer,
  expiry_date       date,
  file_path         text,          -- object path in the private 'credentials' bucket
  provider          text,
  provider_ref      text,
  review_note       text,
  reviewed_by       uuid references public.profiles(id),
  reviewed_at       timestamptz,
  metadata          jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now()
);
create index credentials_user_idx on public.credentials (user_id, kind, created_at desc);
create index credentials_review_idx on public.credentials (status) where status in ('SUBMITTED','NEEDS_MANUAL_REVIEW');

-- An emergency contact needs no review: it is accepted as submitted.
create function public.credentials_before_insert() returns trigger
language plpgsql as $$
begin
  if new.kind = 'EMERGENCY_CONTACT' then
    new.status := 'VERIFIED';
  end if;
  return new;
end $$;
create trigger credentials_before_insert before insert on public.credentials
  for each row execute function public.credentials_before_insert();

-- Which credential kinds make a profile VERIFIED. Keep in sync with src/app/core/verification/requirements.ts.
create function public.required_credentials(r public.user_role) returns public.credential_kind[]
language sql immutable as $$
  select case r
    when 'DOCTOR'     then array['COUNCIL_REGISTRATION','DEGREE','AADHAAR','PAN','SELFIE']::public.credential_kind[]
    when 'NURSE'      then array['COUNCIL_REGISTRATION','DEGREE','AADHAAR','PAN']::public.credential_kind[]
    when 'PHARMACIST' then array['COUNCIL_REGISTRATION','DEGREE','AADHAAR','PAN']::public.credential_kind[]
    when 'WARD_BOY'   then array['AADHAAR','PAN','POLICE_CLEARANCE','EMERGENCY_CONTACT']::public.credential_kind[]
    when 'HOSPITAL'   then array['ESTABLISHMENT_LICENSE','GSTIN','PAN','SIGNATORY_LETTER']::public.credential_kind[]
    else array[]::public.credential_kind[]
  end;
$$;

create function public.recompute_verification(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.user_role;
  req public.credential_kind[];
  total int;
  n_verified int;
  n_bad int;
  n_present int;
  s public.verification_status;
begin
  select role into r from public.profiles where id = p_user;
  if r is null or r = 'ADMIN' then return; end if;
  req := public.required_credentials(r);
  total := coalesce(array_length(req, 1), 0);
  if total = 0 then return; end if;

  with latest as (
    select distinct on (kind) kind, status
    from public.credentials
    where user_id = p_user and kind = any (req)
    order by kind, created_at desc
  )
  select count(*) filter (where status = 'VERIFIED'),
         count(*) filter (where status in ('REJECTED','EXPIRED')),
         count(*)
    into n_verified, n_bad, n_present
  from latest;

  s := case
    when n_verified = total then 'VERIFIED'
    when n_bad > 0          then 'REJECTED'
    when n_present = total  then 'PENDING_REVIEW'
    when n_present > 0      then 'IN_PROGRESS'
    else 'NOT_STARTED'
  end::public.verification_status;

  update public.profiles set verification_status = s
  where id = p_user and verification_status is distinct from s;
end $$;
revoke execute on function public.recompute_verification(uuid) from public, anon, authenticated;

create function public.credentials_after_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.recompute_verification(new.user_id);
  return new;
end $$;
create trigger credentials_after_change after insert or update of status on public.credentials
  for each row execute function public.credentials_after_change();

-- ---------------------------------------------------------------- shifts, pricing, payments
-- Rate card. The silent margin lives HERE and in shifts; no client-facing view exposes it.
create table public.pricing_config (
  role_required  public.user_role primary key,
  margin_pct     numeric(5,2)  not null default 0,
  margin_flat    numeric(10,2) not null default 0,
  gst_pct        numeric(5,2)  not null default 18,
  tds_194j_pct   numeric(5,2)  not null default 0
);
insert into public.pricing_config (role_required, margin_pct, margin_flat, gst_pct, tds_194j_pct) values
  ('DOCTOR',     12, 0,   18, 10),   -- ASSUMPTION: 10% TDS u/s 194J on doctors' professional fees — confirm with your CA
  ('NURSE',      12, 0,   18, 0),
  ('PHARMACIST', 12, 0,   18, 0),
  ('WARD_BOY',    0, 120, 18, 0);

create table public.shifts (
  id                      uuid primary key default gen_random_uuid(),
  hospital_id             uuid not null references public.profiles(id),
  practitioner_id         uuid references public.profiles(id),
  role_required           public.user_role not null check (role_required in ('DOCTOR','NURSE','PHARMACIST','WARD_BOY')),
  specialty               text,
  starts_at               timestamptz not null,
  ends_at                 timestamptz not null,
  status                  public.shift_status not null default 'OPEN',
  arrival_code            text,
  checkin_at              timestamptz,
  checkout_at             timestamptz,
  -- money (INR). Only practitioner_net_payout is an input; the rest is derived by apply_shift_pricing().
  practitioner_net_payout numeric(10,2) not null check (practitioner_net_payout > 0),
  hospital_billed_amount  numeric(10,2) not null default 0,
  gst_on_margin           numeric(10,2) not null default 0,
  tds_194j_deducted       numeric(10,2) not null default 0,
  net_platform_revenue    numeric(10,2) not null default 0,
  rebroadcast_at          timestamptz,   -- set when a suspended practitioner's shift is re-opened to other staff
  created_at              timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index shifts_hospital_idx on public.shifts (hospital_id, starts_at desc);
create index shifts_practitioner_idx on public.shifts (practitioner_id, starts_at desc);
create index shifts_open_idx on public.shifts (role_required, starts_at) where status = 'OPEN';

-- Margin is GST-inclusive:  billed = payout + margin;  gst_on_margin = margin * g/(100+g);  revenue = margin - gst.
-- TDS is a statutory withholding from the practitioner's payout, tracked for the ledger; it is NOT platform revenue.
create function public.apply_shift_pricing() returns trigger
language plpgsql set search_path = public as $$
declare
  c public.pricing_config;
  m numeric;
begin
  select * into c from public.pricing_config where role_required = new.role_required;
  if not found then
    raise exception 'No pricing_config row for role %', new.role_required;
  end if;
  m := round(new.practitioner_net_payout * c.margin_pct / 100 + c.margin_flat, 2);
  new.hospital_billed_amount := new.practitioner_net_payout + m;
  new.gst_on_margin          := round(m * c.gst_pct / (100 + c.gst_pct), 2);
  new.tds_194j_deducted      := round(new.practitioner_net_payout * c.tds_194j_pct / 100, 2);
  new.net_platform_revenue   := m - new.gst_on_margin;
  return new;
end $$;
create trigger shifts_pricing before insert or update of practitioner_net_payout, role_required on public.shifts
  for each row execute function public.apply_shift_pricing();

create table public.payments (
  shift_id                    uuid primary key references public.shifts(id) on delete cascade,
  practitioner_payment_status public.practitioner_payment_status,   -- NULL while no practitioner is assigned
  hospital_payment_status     public.hospital_payment_status not null default 'UNPAID_DRAFT',
  escrow_provider_ref         text,
  payout_provider_ref         text unique,
  utr                         text,
  paid_at                     timestamptz,
  payout_failed               boolean not null default false,
  failure_reason              text,
  retry_count                 integer not null default 0,
  updated_at                  timestamptz not null default now()
);

create table public.audit_log (
  id         bigint generated always as identity primary key,
  actor_id   uuid references public.profiles(id),   -- NULL = system job
  action     text not null,
  target_id  uuid,
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_created_idx on public.audit_log (created_at desc);

-- ---------------------------------------------------------------- admin functions
create function public.suspend_account(p_target uuid, p_reason text, p_duration text) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.profiles;
  until_ts timestamptz;
  n_shifts int := 0;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'A suspension reason is required.';
  end if;
  if p_duration not in ('7_DAYS','30_DAYS','PERMANENT') then
    raise exception 'Duration must be 7_DAYS, 30_DAYS or PERMANENT.';
  end if;

  select * into t from public.profiles where id = p_target for update;
  if not found then raise exception 'Account not found.'; end if;
  if t.role = 'ADMIN' then raise exception 'Admin accounts cannot be suspended.'; end if;

  until_ts := case p_duration
    when '7_DAYS'  then now() + interval '7 days'
    when '30_DAYS' then now() + interval '30 days'
    else null
  end;

  update public.profiles
     set account_status = 'SUSPENDED', suspension_reason = btrim(p_reason),
         suspended_at = now(), suspended_until = until_ts
   where id = p_target;

  if t.role = 'HOSPITAL' then
    -- Cancel upcoming unstarted shifts and refund anything held in escrow for them.
    with cancelled as (
      update public.shifts set status = 'CANCELLED'
       where hospital_id = p_target and status in ('OPEN','CONFIRMED') and starts_at > now()
      returning id
    ), refunded as (
      update public.payments set hospital_payment_status = 'REFUNDED_CANCELLED',
                                 practitioner_payment_status = null, updated_at = now()
       where shift_id in (select id from cancelled) and hospital_payment_status = 'ESCROW_LOCKED'
      returning shift_id
    )
    select count(*) into n_shifts from cancelled;
  else
    -- Practitioner: release upcoming unstarted shifts and re-open them to other staff (rebroadcast).
    with released as (
      update public.shifts set practitioner_id = null, status = 'OPEN', rebroadcast_at = now()
       where practitioner_id = p_target and status = 'CONFIRMED' and starts_at > now()
      returning id
    ), reset as (
      update public.payments set practitioner_payment_status = null, updated_at = now()
       where shift_id in (select id from released)
      returning shift_id
    )
    select count(*) into n_shifts from released;
  end if;

  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'ACCOUNT_SUSPENDED', p_target,
          jsonb_build_object('reason', btrim(p_reason), 'duration', p_duration, 'until', until_ts,
                             'role', t.role, 'shifts_affected', n_shifts));
end $$;

create function public.reinstate_account(p_target uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.profiles
     set account_status = 'ACTIVE', suspension_reason = null, suspended_at = null, suspended_until = null
   where id = p_target and account_status = 'SUSPENDED';
  if not found then raise exception 'Account is not suspended.'; end if;
  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'ACCOUNT_REINSTATED', p_target, jsonb_build_object('note', p_note));
end $$;

-- Schedule hourly:  select cron.schedule('lift-suspensions', '0 * * * *', 'select public.lift_expired_suspensions()');
create function public.lift_expired_suspensions() returns integer
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  with lifted as (
    update public.profiles
       set account_status = 'ACTIVE', suspension_reason = null, suspended_at = null, suspended_until = null
     where account_status = 'SUSPENDED' and suspended_until is not null and suspended_until <= now()
    returning id
  ), logged as (
    insert into public.audit_log (actor_id, action, target_id, details)
    select null, 'SUSPENSION_EXPIRED', id, '{}'::jsonb from lifted
    returning 1
  )
  select count(*) into n from lifted;
  return n;
end $$;
revoke execute on function public.lift_expired_suspensions() from public, anon, authenticated;

create function public.review_credential(p_id uuid, p_decision text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare c public.credentials;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_decision not in ('VERIFIED','REJECTED') then
    raise exception 'Decision must be VERIFIED or REJECTED.';
  end if;
  if p_decision = 'REJECTED' and coalesce(btrim(p_note), '') = '' then
    raise exception 'A note is required when rejecting a credential.';
  end if;
  update public.credentials
     set status = p_decision::public.credential_status, review_note = p_note,
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_id
  returning * into c;
  if not found then raise exception 'Credential not found.'; end if;
  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'CREDENTIAL_' || p_decision, c.user_id,
          jsonb_build_object('credential_id', c.id, 'kind', c.kind, 'note', p_note));
end $$;

-- ---------------------------------------------------------------- audience views
-- Default (definer) views run as the owner, so they can read the admin-only base tables; each one filters
-- on auth.uid() itself. Suspended accounts get zero rows.
create view public.v_practitioner_shifts as
select s.id, hp.full_name as hospital_name, s.role_required, s.starts_at, s.ends_at, s.status,
       s.checkin_at, s.checkout_at,
       s.practitioner_net_payout,
       p.practitioner_payment_status, p.utr, p.paid_at
from public.shifts s
join public.profiles hp on hp.id = s.hospital_id
left join public.payments p on p.shift_id = s.id
where s.practitioner_id = auth.uid() and public.account_is_active();

create view public.v_hospital_shifts as
select s.id, s.role_required, s.starts_at, s.ends_at, s.status, s.checkin_at, s.checkout_at,
       pr.full_name as practitioner_name,
       s.hospital_billed_amount,
       p.hospital_payment_status
from public.shifts s
left join public.profiles pr on pr.id = s.practitioner_id
left join public.payments p on p.shift_id = s.id
where s.hospital_id = auth.uid() and public.account_is_active();

-- Invoker view: relies on the admin-only RLS of the underlying tables.
create view public.v_admin_shifts with (security_invoker = true) as
select s.id, hp.full_name as hospital_name, pr.full_name as practitioner_name,
       s.role_required, s.starts_at, s.ends_at, s.status, s.checkin_at, s.checkout_at,
       s.hospital_billed_amount, s.practitioner_net_payout, s.gst_on_margin, s.tds_194j_deducted,
       s.net_platform_revenue,
       p.practitioner_payment_status, p.hospital_payment_status, p.utr, coalesce(p.payout_failed, false) as payout_failed
from public.shifts s
join public.profiles hp on hp.id = s.hospital_id
left join public.profiles pr on pr.id = s.practitioner_id
left join public.payments p on p.shift_id = s.id;

-- ---------------------------------------------------------------- grants
revoke all on public.v_practitioner_shifts, public.v_hospital_shifts, public.v_admin_shifts from anon, public;
grant select on public.v_practitioner_shifts, public.v_hospital_shifts, public.v_admin_shifts to authenticated;

-- Profiles: users may read their own row and edit only name/phone. Everything else goes through functions.
revoke all on public.profiles from anon;
revoke insert, update, delete on public.profiles from authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

revoke all on public.shifts, public.payments, public.pricing_config, public.audit_log from anon;
revoke insert, update, delete on public.shifts, public.payments, public.pricing_config, public.audit_log from authenticated;
revoke update, delete on public.credentials from authenticated;
revoke all on public.credentials from anon, public;

grant execute on function public.suspend_account(uuid, text, text) to authenticated;
grant execute on function public.reinstate_account(uuid, text) to authenticated;
grant execute on function public.review_credential(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------- row level security
alter table public.profiles       enable row level security;
alter table public.credentials    enable row level security;
alter table public.shifts         enable row level security;
alter table public.payments       enable row level security;
alter table public.pricing_config enable row level security;
alter table public.audit_log      enable row level security;

create policy profiles_select_own   on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_select_admin on public.profiles for select to authenticated using (public.is_admin());
create policy profiles_update_own   on public.profiles for update to authenticated
  using (id = auth.uid() and public.account_is_active()) with check (id = auth.uid());

create policy credentials_select_own   on public.credentials for select to authenticated using (user_id = auth.uid());
create policy credentials_select_admin on public.credentials for select to authenticated using (public.is_admin());
-- Clients can only add documents / selfie / emergency contact for themselves, as plain SUBMITTED rows.
-- COUNCIL_REGISTRATION, AADHAAR, PAN and GSTIN rows are created only by the Edge Function (service role).
create policy credentials_insert_own on public.credentials for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.account_is_active()
    and kind in ('DEGREE','SELFIE','POLICE_CLEARANCE','GDA_BLS','EMERGENCY_CONTACT','ESTABLISHMENT_LICENSE','SIGNATORY_LETTER')
    -- WITH CHECK runs after BEFORE triggers, so an emergency contact (auto-verified by trigger) arrives as VERIFIED.
    and (status = 'SUBMITTED' or (kind = 'EMERGENCY_CONTACT' and status = 'VERIFIED'))
    and reviewed_by is null and provider is null and provider_ref is null
    and (file_path is null or file_path like auth.uid()::text || '/%')
  );

create policy shifts_admin_select    on public.shifts         for select to authenticated using (public.is_admin());
create policy payments_admin_select  on public.payments       for select to authenticated using (public.is_admin());
create policy pricing_admin_select   on public.pricing_config for select to authenticated using (public.is_admin());
create policy audit_admin_select     on public.audit_log      for select to authenticated using (public.is_admin());

-- ---------------------------------------------------------------- private document storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('credentials', 'credentials', false, 10485760, array['image/jpeg','image/png','application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = 10485760, allowed_mime_types = array['image/jpeg','image/png','application/pdf'];

create policy credentials_bucket_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'credentials' and (storage.foldername(name))[1] = auth.uid()::text and public.account_is_active());
create policy credentials_bucket_select on storage.objects for select to authenticated
  using (bucket_id = 'credentials' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
-- No update/delete policies: uploaded evidence is immutable from the client.
