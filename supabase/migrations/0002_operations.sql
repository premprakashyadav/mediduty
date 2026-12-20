-- =====================================================================
-- MediDuty — operations: shift lifecycle, wallet & escrow, payouts, disputes, ratings, notifications
-- Apply after 0001_init.sql.
--
-- Same rules as 0001:
--   * clients never write tables directly — every state change is a SECURITY DEFINER function that checks
--     who is calling and what state the shift is in;
--   * practitioners and hospitals only read audience-specific views (no cross-side money columns);
--   * functions meant for the Edge Functions (service role) are revoked from every client role.
-- =====================================================================

-- ---------------------------------------------------------------- settings
create table public.app_settings (key text primary key, value numeric not null);
insert into public.app_settings (key, value) values
  ('free_cancel_hours', 24),        -- hospital may cancel an assigned shift free of charge this far ahead
  ('checkin_window_minutes', 30),   -- practitioner may check in this long before the start
  ('no_show_grace_minutes', 30),    -- hospital may mark a no-show this long after the start
  ('max_code_attempts', 5),         -- wrong arrival-code entries before checkout locks
  ('min_billed_amount', 100),
  ('max_billed_amount', 500000);

create function public.setting(k text) returns numeric
language sql stable security definer set search_path = public as $$
  select value from public.app_settings where key = k;
$$;

-- ---------------------------------------------------------------- profile extras
alter table public.profiles
  add column city text,
  add column address text,
  add column availability_radius_km integer check (availability_radius_km between 1 and 200),
  add column specialties text[] not null default '{}' check (cardinality(specialties) <= 20);
alter table public.profiles alter column reliability_score set default 86;
grant update (city, address, availability_radius_km, specialties) on public.profiles to authenticated;

-- TDS is NOT assumed: it is 0 until your CA confirms applicability and rate (see README).
update public.pricing_config set tds_194j_pct = 0;

-- ---------------------------------------------------------------- shift / payment columns
alter table public.shifts
  add column notes text check (char_length(notes) <= 500),
  add column code_attempts integer not null default 0,
  add column cancelled_by uuid references public.profiles(id),
  add column cancel_reason text,
  add column accepted_at timestamptz;

alter table public.payments
  add column dispute_reason text,
  add column disputed_by uuid references public.profiles(id),
  add column disputed_at timestamptz,
  add column payout_amount numeric(10,2),        -- what is actually transferred (net payout minus any TDS)
  add column payout_requested_at timestamptz,
  add column payout_claimed_at timestamptz;

-- ---------------------------------------------------------------- new tables
create table public.payout_accounts (
  user_id                  uuid primary key references public.profiles(id) on delete cascade,
  method                   text not null check (method in ('UPI','BANK')),
  display_label            text not null,                -- e.g. "UPI • ab***@okhdfc" — full numbers are never stored
  provider_fund_account_id text not null,
  verified                 boolean not null default false,
  updated_at               timestamptz not null default now()
);

create table public.hospital_wallets (
  hospital_id uuid primary key references public.profiles(id) on delete cascade,
  balance     numeric(12,2) not null default 0 check (balance >= 0)
);

create table public.wallet_transactions (
  id            bigint generated always as identity primary key,
  hospital_id   uuid not null references public.profiles(id),
  shift_id      uuid references public.shifts(id),
  kind          text not null check (kind in ('TOPUP','ESCROW_LOCK','REFUND')),
  amount        numeric(12,2) not null,                  -- signed: negative = money locked into escrow
  balance_after numeric(12,2) not null,
  provider_ref  text unique,                             -- gateway payment id; makes top-ups idempotent
  created_at    timestamptz not null default now()
);
create index wallet_tx_idx on public.wallet_transactions (hospital_id, created_at desc);

create table public.shift_ratings (
  id         bigint generated always as identity primary key,
  shift_id   uuid not null references public.shifts(id) on delete cascade,
  rater_id   uuid not null references public.profiles(id),
  ratee_id   uuid not null references public.profiles(id),
  stars      smallint not null check (stars between 1 and 5),
  comment    text check (char_length(comment) <= 500),
  created_at timestamptz not null default now(),
  unique (shift_id, rater_id)
);

create table public.reliability_events (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  shift_id   uuid references public.shifts(id) on delete set null,
  kind       text not null check (kind in ('COMPLETED','NO_SHOW','LATE_WITHDRAWAL')),
  created_at timestamptz not null default now()
);
create index reliability_events_idx on public.reliability_events (user_id);

create table public.notifications (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  kind       text not null,
  title      text not null,
  body       text not null,
  shift_id   uuid references public.shifts(id) on delete set null,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------- internal helpers (never callable by clients)
create function public._me() returns public.profiles
language sql stable security definer set search_path = public as $$
  select * from public.profiles where id = auth.uid();
$$;

create function public.notify(p_user uuid, p_kind text, p_title text, p_body text, p_shift uuid default null) returns void
language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, kind, title, body, shift_id) values (p_user, p_kind, p_title, p_body, p_shift);
$$;

create function public.notify_matching_practitioners(p_shift uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare s public.shifts; n integer;
begin
  select * into s from public.shifts where id = p_shift;
  insert into public.notifications (user_id, kind, title, body, shift_id)
  select p.id, 'SHIFT_AVAILABLE', 'New shift available',
         format('A %s shift on %s is open for booking.', lower(replace(s.role_required::text, '_', ' ')),
                to_char(s.starts_at at time zone 'Asia/Kolkata', 'DD Mon, HH12:MI AM')),
         s.id
    from public.profiles p
   where p.role = s.role_required
     and p.verification_status = 'VERIFIED'
     and (p.account_status = 'ACTIVE' or (p.suspended_until is not null and p.suspended_until <= now()))
   limit 500;
  get diagnostics n = row_count;
  return n;
end $$;

create function public.recompute_reliability(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare avg_r numeric; done integer; bad integer; score integer;
begin
  select coalesce(avg(stars), 4.0) into avg_r from public.shift_ratings where ratee_id = p_user;
  select count(*) filter (where kind = 'COMPLETED'), count(*) filter (where kind in ('NO_SHOW','LATE_WITHDRAWAL'))
    into done, bad from public.reliability_events where user_id = p_user;
  -- 70 points from average rating (default 4.0 when unrated) + 30 points from completion rate.
  score := round(70 * avg_r / 5 + 30 * (case when done + bad = 0 then 1 else done::numeric / (done + bad) end));
  update public.profiles set reliability_score = least(100, greatest(0, score)) where id = p_user;
end $$;

-- Moves a hospital's billed amount from its wallet into escrow. Returns false if the balance is too low.
create function public.lock_escrow(p_shift uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare s public.shifts; pay public.payments; bal numeric;
begin
  select * into s from public.shifts where id = p_shift for update;
  select * into pay from public.payments where shift_id = p_shift for update;
  if pay.shift_id is null then return false; end if;
  if pay.hospital_payment_status <> 'UNPAID_DRAFT' then
    return pay.hospital_payment_status = 'ESCROW_LOCKED';
  end if;
  insert into public.hospital_wallets (hospital_id) values (s.hospital_id) on conflict do nothing;
  select balance into bal from public.hospital_wallets where hospital_id = s.hospital_id for update;
  if bal < s.hospital_billed_amount then return false; end if;
  update public.hospital_wallets set balance = balance - s.hospital_billed_amount
   where hospital_id = s.hospital_id returning balance into bal;
  insert into public.wallet_transactions (hospital_id, shift_id, kind, amount, balance_after)
  values (s.hospital_id, p_shift, 'ESCROW_LOCK', -s.hospital_billed_amount, bal);
  update public.payments
     set hospital_payment_status = 'ESCROW_LOCKED',
         practitioner_payment_status = case when s.practitioner_id is not null then 'ESCROW_FUNDED'::public.practitioner_payment_status end,
         updated_at = now()
   where shift_id = p_shift;
  if s.status = 'OPEN' and s.practitioner_id is null then
    perform public.notify_matching_practitioners(p_shift);
  end if;
  return true;
end $$;

-- Returns escrowed money to the hospital's wallet.
create function public.refund_escrow(p_shift uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare s public.shifts; pay public.payments; bal numeric;
begin
  select * into s from public.shifts where id = p_shift;
  select * into pay from public.payments where shift_id = p_shift for update;
  if pay.shift_id is null or pay.hospital_payment_status <> 'ESCROW_LOCKED' then return false; end if;
  insert into public.hospital_wallets (hospital_id) values (s.hospital_id) on conflict do nothing;
  update public.hospital_wallets set balance = balance + s.hospital_billed_amount
   where hospital_id = s.hospital_id returning balance into bal;
  insert into public.wallet_transactions (hospital_id, shift_id, kind, amount, balance_after)
  values (s.hospital_id, p_shift, 'REFUND', s.hospital_billed_amount, bal);
  update public.payments
     set hospital_payment_status = 'REFUNDED_CANCELLED', practitioner_payment_status = null, updated_at = now()
   where shift_id = p_shift;
  return true;
end $$;

revoke execute on function public._me(), public.notify(uuid, text, text, text, uuid),
  public.notify_matching_practitioners(uuid), public.recompute_reliability(uuid),
  public.lock_escrow(uuid), public.refund_escrow(uuid), public.setting(text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- hospital actions
-- The hospital enters ONE all-inclusive rate. The practitioner payout is derived from it, so the margin is
-- never typed, shown or stored anywhere a customer can see it.
create function public.post_shift(
  p_role public.user_role, p_starts timestamptz, p_ends timestamptz, p_billed numeric,
  p_specialty text default null, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare me public.profiles; c public.pricing_config; net numeric; sid uuid;
begin
  me := public._me();
  if me.id is null or me.role <> 'HOSPITAL' then raise exception 'Only hospitals can post shifts.' using errcode = '42501'; end if;
  if not public.account_is_active() then raise exception 'Your account is suspended.' using errcode = '42501'; end if;
  if me.verification_status <> 'VERIFIED' then raise exception 'Complete hospital verification before posting shifts.'; end if;
  if p_role not in ('DOCTOR','NURSE','PHARMACIST','WARD_BOY') then raise exception 'Choose a valid staff type.'; end if;
  if p_starts <= now() then raise exception 'The shift must start in the future.'; end if;
  if p_ends - p_starts < interval '1 hour' or p_ends - p_starts > interval '24 hours' then
    raise exception 'A shift must be between 1 and 24 hours long.';
  end if;
  if p_billed is null or p_billed < public.setting('min_billed_amount') or p_billed > public.setting('max_billed_amount') then
    raise exception 'The shift rate must be between % and %.', public.setting('min_billed_amount'), public.setting('max_billed_amount');
  end if;
  if char_length(coalesce(p_specialty, '')) > 80 or char_length(coalesce(p_notes, '')) > 500 then
    raise exception 'Specialty or notes are too long.';
  end if;

  select * into c from public.pricing_config where role_required = p_role;
  net := floor(((p_billed - c.margin_flat) / (1 + c.margin_pct / 100)) * 100) / 100;
  if net <= 0 then raise exception 'That rate is too low for this role.'; end if;

  insert into public.shifts (hospital_id, role_required, specialty, notes, starts_at, ends_at, practitioner_net_payout)
  values (me.id, p_role, nullif(btrim(p_specialty), ''), nullif(btrim(p_notes), ''), p_starts, p_ends, net)
  returning id into sid;
  insert into public.payments (shift_id, hospital_payment_status) values (sid, 'UNPAID_DRAFT');

  perform public.lock_escrow(sid);   -- funds it straight away when the wallet balance allows
  return sid;
end $$;

create function public.fund_shift(p_shift uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shifts;
begin
  select * into s from public.shifts where id = p_shift;
  if s.id is null or s.hospital_id <> auth.uid() then raise exception 'Shift not found.' using errcode = '42501'; end if;
  if not public.account_is_active() then raise exception 'Your account is suspended.' using errcode = '42501'; end if;
  if s.status not in ('OPEN','CONFIRMED') or s.starts_at <= now() then raise exception 'This shift can no longer be funded.'; end if;
  if not public.lock_escrow(p_shift) then
    raise exception 'Insufficient wallet balance. Top up your wallet and try again.';
  end if;
end $$;

create function public.cancel_shift(p_shift uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shifts;
begin
  select * into s from public.shifts where id = p_shift for update;
  if s.id is null or s.hospital_id <> auth.uid() then raise exception 'Shift not found.' using errcode = '42501'; end if;
  if s.status not in ('OPEN','CONFIRMED') then raise exception 'This shift can no longer be cancelled.'; end if;
  if s.practitioner_id is not null and s.starts_at - now() < make_interval(hours => public.setting('free_cancel_hours')::int) then
    raise exception 'The free cancellation window (% hours before start) has passed. Please contact support.', public.setting('free_cancel_hours')::int;
  end if;
  update public.shifts set status = 'CANCELLED', cancelled_by = auth.uid(), cancel_reason = left(p_reason, 200) where id = p_shift;
  perform public.refund_escrow(p_shift);
  if s.practitioner_id is not null then
    perform public.notify(s.practitioner_id, 'SHIFT_CANCELLED', 'Shift cancelled', 'The hospital cancelled a shift you had booked.', p_shift);
  end if;
end $$;

-- Reception enters the 6-digit code the practitioner shows them. Returns OK | WRONG_CODE | LOCKED.
-- (Returns instead of raising so the failed-attempt counter is not rolled back.)
create function public.confirm_checkout(p_shift uuid, p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare s public.shifts; pay public.payments;
begin
  select * into s from public.shifts where id = p_shift for update;
  if s.id is null or s.hospital_id <> auth.uid() then raise exception 'Shift not found.' using errcode = '42501'; end if;
  if not public.account_is_active() then raise exception 'Your account is suspended.' using errcode = '42501'; end if;
  if s.status <> 'IN_PROGRESS' then raise exception 'This shift is not in progress.'; end if;
  select * into pay from public.payments where shift_id = p_shift for update;
  if pay.practitioner_payment_status = 'ON_HOLD_DISPUTE' then raise exception 'This shift is under dispute. Our team will resolve it.'; end if;
  if s.code_attempts >= public.setting('max_code_attempts') then return 'LOCKED'; end if;
  if p_code is distinct from s.arrival_code then
    update public.shifts set code_attempts = code_attempts + 1 where id = p_shift;
    return 'WRONG_CODE';
  end if;

  update public.shifts set status = 'COMPLETED', checkout_at = now() where id = p_shift;
  update public.payments
     set practitioner_payment_status = 'PROCESSING_PAYOUT',
         payout_amount = s.practitioner_net_payout - s.tds_194j_deducted,
         payout_requested_at = now(), updated_at = now()
   where shift_id = p_shift;
  insert into public.reliability_events (user_id, shift_id, kind) values (s.practitioner_id, p_shift, 'COMPLETED');
  perform public.recompute_reliability(s.practitioner_id);
  perform public.notify(s.practitioner_id, 'CHECKOUT_CONFIRMED', 'Checkout confirmed', 'Your payout is being processed.', p_shift);
  return 'OK';
end $$;

create function public.mark_no_show(p_shift uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shifts;
begin
  select * into s from public.shifts where id = p_shift for update;
  if s.id is null or s.hospital_id <> auth.uid() then raise exception 'Shift not found.' using errcode = '42501'; end if;
  if s.status <> 'CONFIRMED' then raise exception 'Only a confirmed shift that was never started can be marked as a no-show.'; end if;
  if now() < s.starts_at + make_interval(mins => public.setting('no_show_grace_minutes')::int) then
    raise exception 'You can mark a no-show % minutes after the shift start time.', public.setting('no_show_grace_minutes')::int;
  end if;
  update public.shifts set status = 'NO_SHOW' where id = p_shift;
  perform public.refund_escrow(p_shift);
  insert into public.reliability_events (user_id, shift_id, kind) values (s.practitioner_id, p_shift, 'NO_SHOW');
  perform public.recompute_reliability(s.practitioner_id);
  perform public.notify(s.practitioner_id, 'NO_SHOW', 'Marked as no-show', 'A shift was marked as a no-show. This affects your reliability score.', p_shift);
  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'NO_SHOW_MARKED', s.practitioner_id, jsonb_build_object('shift_id', p_shift));
end $$;

-- ---------------------------------------------------------------- practitioner actions
create function public.accept_shift(p_shift uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles; s public.shifts; pay public.payments; code text;
begin
  me := public._me();
  if me.id is null or me.role not in ('DOCTOR','NURSE','PHARMACIST','WARD_BOY') then raise exception 'Only practitioners can accept shifts.' using errcode = '42501'; end if;
  if not public.account_is_active() then raise exception 'Your account is suspended.' using errcode = '42501'; end if;
  if me.verification_status <> 'VERIFIED' then raise exception 'Complete verification before accepting shifts.'; end if;

  select * into s from public.shifts where id = p_shift for update;
  select * into pay from public.payments where shift_id = p_shift for update;
  if s.id is null or s.status <> 'OPEN' or s.practitioner_id is not null or pay.hospital_payment_status is distinct from 'ESCROW_LOCKED' then
    raise exception 'This shift is no longer available.';
  end if;
  if s.role_required <> me.role then raise exception 'This shift is for a different role.'; end if;
  if s.starts_at <= now() then raise exception 'This shift has already started.'; end if;
  if exists (select 1 from public.shifts x
              where x.practitioner_id = me.id and x.status in ('CONFIRMED','IN_PROGRESS')
                and tstzrange(x.starts_at, x.ends_at) && tstzrange(s.starts_at, s.ends_at)) then
    raise exception 'You already have a shift that overlaps this one.';
  end if;

  code := lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0');
  update public.shifts
     set practitioner_id = me.id, status = 'CONFIRMED', arrival_code = code, accepted_at = now(),
         rebroadcast_at = null, code_attempts = 0
   where id = p_shift;
  update public.payments set practitioner_payment_status = 'ESCROW_FUNDED', updated_at = now() where shift_id = p_shift;
  perform public.notify(s.hospital_id, 'SHIFT_ACCEPTED', 'Shift booked', format('%s accepted your shift.', me.full_name), p_shift);
end $$;

create function public.withdraw_from_shift(p_shift uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shifts; late boolean;
begin
  select * into s from public.shifts where id = p_shift for update;
  if s.id is null or s.practitioner_id is distinct from auth.uid() then raise exception 'Shift not found.' using errcode = '42501'; end if;
  if s.status <> 'CONFIRMED' then raise exception 'You can only withdraw from a shift that has not started.'; end if;
  late := s.starts_at - now() < make_interval(hours => public.setting('free_cancel_hours')::int);
  update public.shifts
     set practitioner_id = null, status = 'OPEN', arrival_code = null, accepted_at = null, rebroadcast_at = now(), code_attempts = 0
   where id = p_shift;
  update public.payments set practitioner_payment_status = null, updated_at = now() where shift_id = p_shift;
  if late then
    insert into public.reliability_events (user_id, shift_id, kind) values (auth.uid(), p_shift, 'LATE_WITHDRAWAL');
    perform public.recompute_reliability(auth.uid());
  end if;
  perform public.notify(s.hospital_id, 'PRACTITIONER_WITHDREW', 'Staff withdrew',
                        'A booked practitioner withdrew. The shift has been re-opened to other staff.', p_shift);
  perform public.notify_matching_practitioners(p_shift);
end $$;

create function public.check_in(p_shift uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shifts;
begin
  select * into s from public.shifts where id = p_shift for update;
  if s.id is null or s.practitioner_id is distinct from auth.uid() then raise exception 'Shift not found.' using errcode = '42501'; end if;
  if not public.account_is_active() then raise exception 'Your account is suspended.' using errcode = '42501'; end if;
  if s.status <> 'CONFIRMED' then raise exception 'This shift cannot be checked in to.'; end if;
  if now() < s.starts_at - make_interval(mins => public.setting('checkin_window_minutes')::int) then
    raise exception 'You can check in up to % minutes before the shift starts.', public.setting('checkin_window_minutes')::int;
  end if;
  if now() > s.ends_at then raise exception 'This shift has already ended.'; end if;
  update public.shifts set status = 'IN_PROGRESS', checkin_at = now() where id = p_shift;
  update public.payments set practitioner_payment_status = 'PENDING_CHECKOUT', updated_at = now() where shift_id = p_shift;
  perform public.notify(s.hospital_id, 'CHECKED_IN', 'Staff checked in', 'Your booked practitioner has arrived and checked in.', p_shift);
end $$;

-- ---------------------------------------------------------------- shared actions
create function public.rate_shift(p_shift uuid, p_stars integer, p_comment text default null) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shifts; ratee uuid;
begin
  select * into s from public.shifts where id = p_shift;
  if s.id is null or (auth.uid() is distinct from s.hospital_id and auth.uid() is distinct from s.practitioner_id) then
    raise exception 'Shift not found.' using errcode = '42501';
  end if;
  if s.status <> 'COMPLETED' then raise exception 'You can rate a shift once it is completed.'; end if;
  ratee := case when auth.uid() = s.hospital_id then s.practitioner_id else s.hospital_id end;
  begin
    insert into public.shift_ratings (shift_id, rater_id, ratee_id, stars, comment)
    values (p_shift, auth.uid(), ratee, p_stars, nullif(btrim(p_comment), ''));
  exception when unique_violation then
    raise exception 'You have already rated this shift.';
  end;
  perform public.recompute_reliability(ratee);
end $$;

create function public.flag_dispute(p_shift uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shifts; pay public.payments; other uuid;
begin
  select * into s from public.shifts where id = p_shift for update;
  if s.id is null or (auth.uid() is distinct from s.hospital_id and auth.uid() is distinct from s.practitioner_id) then
    raise exception 'Shift not found.' using errcode = '42501';
  end if;
  if char_length(coalesce(btrim(p_reason), '')) < 10 then raise exception 'Please describe the problem (at least 10 characters).'; end if;
  if s.status not in ('IN_PROGRESS','COMPLETED') then raise exception 'Only an in-progress or completed shift can be disputed.'; end if;
  select * into pay from public.payments where shift_id = p_shift for update;
  if pay.practitioner_payment_status = 'PAID_SAME_DAY' then raise exception 'This shift has already been paid out.'; end if;
  if pay.practitioner_payment_status = 'ON_HOLD_DISPUTE' then raise exception 'This shift is already under dispute.'; end if;
  if pay.payout_provider_ref is not null and not pay.payout_failed then raise exception 'The payout has already been sent to the bank.'; end if;
  update public.payments
     set practitioner_payment_status = 'ON_HOLD_DISPUTE', dispute_reason = left(btrim(p_reason), 500),
         disputed_by = auth.uid(), disputed_at = now(), updated_at = now()
   where shift_id = p_shift;
  other := case when auth.uid() = s.hospital_id then s.practitioner_id else s.hospital_id end;
  perform public.notify(other, 'DISPUTE_FLAGGED', 'Shift under review', 'The other party flagged this shift. Our team will review attendance and timing.', p_shift);
  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'DISPUTE_FLAGGED', s.practitioner_id, jsonb_build_object('shift_id', p_shift, 'reason', left(btrim(p_reason), 500)));
end $$;

create function public.mark_notifications_read(p_ids bigint[] default null) returns void
language sql security invoker set search_path = public as $$
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
$$;

-- ---------------------------------------------------------------- admin actions
create function public.admin_resolve_dispute(p_shift uuid, p_resolution text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shifts; pay public.payments;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_resolution not in ('RELEASE','REFUND') then raise exception 'Resolution must be RELEASE or REFUND.'; end if;
  if char_length(coalesce(btrim(p_note), '')) < 5 then raise exception 'Add a short note explaining the decision.'; end if;
  select * into s from public.shifts where id = p_shift for update;
  select * into pay from public.payments where shift_id = p_shift for update;
  if pay.practitioner_payment_status is distinct from 'ON_HOLD_DISPUTE' then raise exception 'This shift is not under dispute.'; end if;

  if p_resolution = 'RELEASE' then
    update public.shifts set status = 'COMPLETED', checkout_at = coalesce(checkout_at, now()) where id = p_shift;
    update public.payments
       set practitioner_payment_status = 'PROCESSING_PAYOUT', payout_amount = s.practitioner_net_payout - s.tds_194j_deducted,
           payout_requested_at = now(), dispute_reason = null, disputed_by = null, disputed_at = null, updated_at = now()
     where shift_id = p_shift;
    insert into public.reliability_events (user_id, shift_id, kind) values (s.practitioner_id, p_shift, 'COMPLETED');
    perform public.recompute_reliability(s.practitioner_id);
  else
    update public.shifts set status = 'CANCELLED', cancelled_by = auth.uid(), cancel_reason = 'Dispute resolved: refunded to hospital' where id = p_shift;
    update public.payments set dispute_reason = null, disputed_by = null, disputed_at = null where shift_id = p_shift;
    perform public.refund_escrow(p_shift);
  end if;

  perform public.notify(s.hospital_id, 'DISPUTE_RESOLVED', 'Dispute resolved', 'Our team resolved the dispute on your shift.', p_shift);
  perform public.notify(s.practitioner_id, 'DISPUTE_RESOLVED', 'Dispute resolved', 'Our team resolved the dispute on your shift.', p_shift);
  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'DISPUTE_RESOLVED_' || p_resolution, s.practitioner_id, jsonb_build_object('shift_id', p_shift, 'note', btrim(p_note)));
end $$;

create function public.request_payout_retry(p_shift uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shifts;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.payments
     set payout_failed = false, failure_reason = null, payout_provider_ref = null, payout_claimed_at = null,
         retry_count = retry_count + 1, payout_requested_at = now(), updated_at = now()
   where shift_id = p_shift and payout_failed and practitioner_payment_status = 'PROCESSING_PAYOUT';
  if not found then raise exception 'There is no failed payout to retry for this shift.'; end if;
  select * into s from public.shifts where id = p_shift;
  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'PAYOUT_RETRY_REQUESTED', s.practitioner_id, jsonb_build_object('shift_id', p_shift));
end $$;

create function public.admin_list_users(
  p_search text default null, p_role public.user_role default null,
  p_account_status public.account_status default null, p_verification public.verification_status default null,
  p_limit integer default 25, p_offset integer default 0
) returns table (
  id uuid, role public.user_role, full_name text, email text, phone text, account_status public.account_status,
  suspension_reason text, suspended_at timestamptz, suspended_until timestamptz,
  verification_status public.verification_status, reliability_score integer, created_at timestamptz, total_count bigint
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select p.id, p.role, p.full_name, p.email, p.phone, p.account_status, p.suspension_reason, p.suspended_at,
         p.suspended_until, p.verification_status, p.reliability_score, p.created_at, count(*) over ()
    from public.profiles p
   where p.role <> 'ADMIN'
     and (p_role is null or p.role = p_role)
     and (p_account_status is null or p.account_status = p_account_status)
     and (p_verification is null or p.verification_status = p_verification)
     and (p_search is null or btrim(p_search) = ''
          or p.full_name ilike '%' || btrim(p_search) || '%'
          or p.email ilike '%' || btrim(p_search) || '%'
          or p.phone ilike '%' || btrim(p_search) || '%')
   order by p.created_at desc
   limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0);
end $$;

-- Reliability breakdown shown on the credential vault (own) and in admin user inspection.
create function public.reliability_breakdown(p_user uuid default null)
returns table (avg_rating numeric, ratings_count bigint, completed bigint, no_shows bigint, late_withdrawals bigint)
language plpgsql stable security definer set search_path = public as $$
declare target uuid := coalesce(p_user, auth.uid());
begin
  if target <> auth.uid() and not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select (select round(avg(stars), 2) from public.shift_ratings where ratee_id = target),
         (select count(*) from public.shift_ratings where ratee_id = target),
         (select count(*) from public.reliability_events where user_id = target and kind = 'COMPLETED'),
         (select count(*) from public.reliability_events where user_id = target and kind = 'NO_SHOW'),
         (select count(*) from public.reliability_events where user_id = target and kind = 'LATE_WITHDRAWAL');
end $$;

-- ---------------------------------------------------------------- service-role functions (Edge Functions only)
create function public.credit_wallet(p_hospital uuid, p_amount numeric, p_ref text) returns boolean
language plpgsql security definer set search_path = public as $$
declare bal numeric;
begin
  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be positive.'; end if;
  if not exists (select 1 from public.profiles where id = p_hospital and role = 'HOSPITAL') then
    raise exception 'Not a hospital account.';
  end if;
  begin
    insert into public.hospital_wallets (hospital_id) values (p_hospital) on conflict do nothing;
    update public.hospital_wallets set balance = balance + p_amount where hospital_id = p_hospital returning balance into bal;
    insert into public.wallet_transactions (hospital_id, kind, amount, balance_after, provider_ref)
    values (p_hospital, 'TOPUP', p_amount, bal, p_ref);
  exception when unique_violation then
    return false;    -- this gateway payment was already credited; the whole block (including the balance bump) rolls back
  end;
  perform public.notify(p_hospital, 'WALLET_TOPUP', 'Wallet topped up', format('₹%s was added to your wallet.', p_amount));
  return true;
end $$;

-- Returns the details the Edge Function needs to send one payout, or NULL if nothing should be sent now.
create function public.claim_payout(p_shift uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay public.payments; s public.shifts; acct public.payout_accounts;
begin
  select * into pay from public.payments where shift_id = p_shift for update;
  if pay.shift_id is null or pay.practitioner_payment_status is distinct from 'PROCESSING_PAYOUT'
     or pay.payout_failed or pay.payout_provider_ref is not null then
    return null;
  end if;
  if pay.payout_claimed_at is not null and pay.payout_claimed_at > now() - interval '10 minutes' then return null; end if;
  select * into s from public.shifts where id = p_shift;
  select * into acct from public.payout_accounts where user_id = s.practitioner_id;
  if acct.user_id is null then
    update public.payments set payout_failed = true, failure_reason = 'No payout account on file', updated_at = now() where shift_id = p_shift;
    perform public.notify(s.practitioner_id, 'PAYOUT_ACCOUNT_NEEDED', 'Add your payout account',
                          'Add a UPI ID or bank account in your wallet so we can send your payout.', p_shift);
    return null;
  end if;
  update public.payments set payout_claimed_at = now() where shift_id = p_shift;
  return jsonb_build_object('shift_id', p_shift, 'practitioner_id', s.practitioner_id, 'amount', pay.payout_amount,
                            'method', acct.method, 'fund_account_id', acct.provider_fund_account_id, 'retry_count', pay.retry_count);
end $$;

create function public.record_payout_initiated(p_shift uuid, p_ref text) returns void
language sql security definer set search_path = public as $$
  update public.payments set payout_provider_ref = p_ref, updated_at = now()
   where shift_id = p_shift and practitioner_payment_status = 'PROCESSING_PAYOUT';
$$;

create function public.fail_payout(p_shift uuid, p_ref text, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.payments
     set payout_failed = true, failure_reason = left(coalesce(p_reason, 'Payout failed'), 300),
         payout_provider_ref = coalesce(p_ref, payout_provider_ref), payout_claimed_at = null, updated_at = now()
   where shift_id = p_shift and practitioner_payment_status = 'PROCESSING_PAYOUT';
  return found;
end $$;

-- Idempotent: providers retry webhooks. Only a payout that is still PROCESSING can settle.
create function public.settle_payout(p_shift uuid, p_ref text, p_utr text) returns boolean
language plpgsql security definer set search_path = public as $$
declare s public.shifts;
begin
  update public.payments
     set practitioner_payment_status = 'PAID_SAME_DAY', hospital_payment_status = 'RELEASED_TO_STAFF',
         payout_provider_ref = coalesce(p_ref, payout_provider_ref), utr = p_utr, paid_at = now(),
         payout_failed = false, failure_reason = null, payout_claimed_at = null, updated_at = now()
   where shift_id = p_shift and practitioner_payment_status = 'PROCESSING_PAYOUT';
  if not found then return false; end if;
  select * into s from public.shifts where id = p_shift;
  perform public.notify(s.practitioner_id, 'PAYOUT_SENT', 'Payout sent', 'Your payout was sent to your bank / UPI.', p_shift);
  insert into public.audit_log (actor_id, action, target_id, details)
  values (null, 'PAYOUT_SETTLED', s.practitioner_id, jsonb_build_object('shift_id', p_shift, 'utr', p_utr));
  return true;
end $$;

-- When a practitioner finally adds a payout account, un-park payouts that were waiting for one.
create function public.release_waiting_payouts(p_user uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.payments set payout_failed = false, failure_reason = null, payout_claimed_at = null, updated_at = now()
   where payout_failed and failure_reason = 'No payout account on file'
     and shift_id in (select id from public.shifts where practitioner_id = p_user);
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.credit_wallet(uuid, numeric, text), public.claim_payout(uuid),
  public.record_payout_initiated(uuid, text), public.fail_payout(uuid, text, text), public.settle_payout(uuid, text, text),
  public.release_waiting_payouts(uuid) from public, anon, authenticated;
grant execute on function public.credit_wallet(uuid, numeric, text), public.claim_payout(uuid),
  public.record_payout_initiated(uuid, text), public.fail_payout(uuid, text, text), public.settle_payout(uuid, text, text),
  public.release_waiting_payouts(uuid) to service_role;

-- Client-callable functions (each one checks the caller itself).
revoke execute on function public.post_shift(public.user_role, timestamptz, timestamptz, numeric, text, text),
  public.fund_shift(uuid), public.cancel_shift(uuid, text), public.confirm_checkout(uuid, text), public.mark_no_show(uuid),
  public.accept_shift(uuid), public.withdraw_from_shift(uuid), public.check_in(uuid), public.rate_shift(uuid, integer, text),
  public.flag_dispute(uuid, text), public.mark_notifications_read(bigint[]), public.admin_resolve_dispute(uuid, text, text),
  public.request_payout_retry(uuid),
  public.admin_list_users(text, public.user_role, public.account_status, public.verification_status, integer, integer),
  public.reliability_breakdown(uuid) from public, anon;
grant execute on function public.post_shift(public.user_role, timestamptz, timestamptz, numeric, text, text),
  public.fund_shift(uuid), public.cancel_shift(uuid, text), public.confirm_checkout(uuid, text), public.mark_no_show(uuid),
  public.accept_shift(uuid), public.withdraw_from_shift(uuid), public.check_in(uuid), public.rate_shift(uuid, integer, text),
  public.flag_dispute(uuid, text), public.mark_notifications_read(bigint[]), public.admin_resolve_dispute(uuid, text, text),
  public.request_payout_retry(uuid),
  public.admin_list_users(text, public.user_role, public.account_status, public.verification_status, integer, integer),
  public.reliability_breakdown(uuid) to authenticated;

-- ---------------------------------------------------------------- suspension, now with wallet refunds + notifications
create or replace function public.suspend_account(p_target uuid, p_reason text, p_duration text) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.profiles; until_ts timestamptz; n_shifts int := 0; r record;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'A suspension reason is required.'; end if;
  if p_duration not in ('7_DAYS','30_DAYS','PERMANENT') then raise exception 'Duration must be 7_DAYS, 30_DAYS or PERMANENT.'; end if;

  select * into t from public.profiles where id = p_target for update;
  if not found then raise exception 'Account not found.'; end if;
  if t.role = 'ADMIN' then raise exception 'Admin accounts cannot be suspended.'; end if;

  until_ts := case p_duration when '7_DAYS' then now() + interval '7 days' when '30_DAYS' then now() + interval '30 days' else null end;
  update public.profiles
     set account_status = 'SUSPENDED', suspension_reason = btrim(p_reason), suspended_at = now(), suspended_until = until_ts
   where id = p_target;

  if t.role = 'HOSPITAL' then
    -- Cancel upcoming unstarted shifts, return escrow to the wallet, tell any booked practitioner.
    for r in
      update public.shifts set status = 'CANCELLED', cancelled_by = auth.uid(), cancel_reason = 'Hospital account suspended'
       where hospital_id = p_target and status in ('OPEN','CONFIRMED') and starts_at > now()
      returning id, practitioner_id
    loop
      perform public.refund_escrow(r.id);
      if r.practitioner_id is not null then
        perform public.notify(r.practitioner_id, 'SHIFT_CANCELLED', 'Shift cancelled', 'A shift you booked was cancelled by the platform.', r.id);
      end if;
      n_shifts := n_shifts + 1;
    end loop;
  else
    -- Release upcoming unstarted shifts and re-open them to other staff (rebroadcast).
    for r in
      update public.shifts set practitioner_id = null, status = 'OPEN', arrival_code = null, accepted_at = null, rebroadcast_at = now()
       where practitioner_id = p_target and status = 'CONFIRMED' and starts_at > now()
      returning id, hospital_id
    loop
      update public.payments set practitioner_payment_status = null, updated_at = now() where shift_id = r.id;
      perform public.notify(r.hospital_id, 'PRACTITIONER_WITHDREW', 'Staff unavailable',
                            'A booked practitioner is no longer available. The shift was re-opened to other staff.', r.id);
      perform public.notify_matching_practitioners(r.id);
      n_shifts := n_shifts + 1;
    end loop;
  end if;

  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'ACCOUNT_SUSPENDED', p_target,
          jsonb_build_object('reason', btrim(p_reason), 'duration', p_duration, 'until', until_ts, 'role', t.role, 'shifts_affected', n_shifts));
end $$;

-- ---------------------------------------------------------------- audience views (rebuilt with the new columns)
drop view public.v_practitioner_shifts, public.v_hospital_shifts, public.v_admin_shifts;

create view public.v_practitioner_shifts as
select s.id, hp.full_name as hospital_name, hp.city as hospital_city, s.role_required, s.specialty, s.starts_at, s.ends_at, s.status,
       s.checkin_at, s.checkout_at,
       case when s.status in ('CONFIRMED','IN_PROGRESS') then s.arrival_code end as arrival_code,
       s.practitioner_net_payout,
       -- Statutory withholding only. Zero unless the platform has configured TDS; never a commission figure.
       s.tds_194j_deducted as tds_withheld,
       p.practitioner_payment_status, p.utr, p.paid_at, p.dispute_reason,
       (select r.stars from public.shift_ratings r where r.shift_id = s.id and r.rater_id = auth.uid()) as rating_given,
       (select r.stars from public.shift_ratings r where r.shift_id = s.id and r.ratee_id = auth.uid()) as rating_received
from public.shifts s
join public.profiles hp on hp.id = s.hospital_id
left join public.payments p on p.shift_id = s.id
where s.practitioner_id = auth.uid() and public.account_is_active();

create view public.v_hospital_shifts as
select s.id, s.role_required, s.specialty, s.notes, s.starts_at, s.ends_at, s.status, s.checkin_at, s.checkout_at,
       pr.full_name as practitioner_name, pr.reliability_score as practitioner_score,
       s.hospital_billed_amount, p.hospital_payment_status, p.dispute_reason,
       (select r.stars from public.shift_ratings r where r.shift_id = s.id and r.rater_id = auth.uid()) as rating_given,
       (select r.stars from public.shift_ratings r where r.shift_id = s.id and r.ratee_id = auth.uid()) as rating_received
from public.shifts s
left join public.profiles pr on pr.id = s.practitioner_id
left join public.payments p on p.shift_id = s.id
where s.hospital_id = auth.uid() and public.account_is_active();

create view public.v_admin_shifts with (security_invoker = true) as
select s.id, s.hospital_id, s.practitioner_id, hp.full_name as hospital_name, pr.full_name as practitioner_name,
       s.role_required, s.specialty, s.starts_at, s.ends_at, s.status, s.checkin_at, s.checkout_at,
       s.hospital_billed_amount, s.practitioner_net_payout, s.gst_on_margin, s.tds_194j_deducted, s.net_platform_revenue,
       p.practitioner_payment_status, p.hospital_payment_status, p.utr, coalesce(p.payout_failed, false) as payout_failed,
       p.failure_reason, p.retry_count, p.payout_amount, p.payout_provider_ref, p.dispute_reason, p.disputed_at
from public.shifts s
join public.profiles hp on hp.id = s.hospital_id
left join public.profiles pr on pr.id = s.practitioner_id
left join public.payments p on p.shift_id = s.id;

-- Open-shift feed: only shifts that are escrow-funded, in the caller's own role, for a verified, active caller.
create view public.v_open_shifts as
select s.id, h.full_name as hospital_name, h.city as hospital_city, s.role_required, s.specialty, s.notes,
       s.starts_at, s.ends_at, s.practitioner_net_payout
from public.shifts s
join public.profiles h on h.id = s.hospital_id
join public.payments p on p.shift_id = s.id
where s.status = 'OPEN' and s.practitioner_id is null and s.starts_at > now()
  and p.hospital_payment_status = 'ESCROW_LOCKED'
  and exists (select 1 from public.profiles me
               where me.id = auth.uid() and me.role = s.role_required and me.verification_status = 'VERIFIED')
  and public.account_is_active();

create view public.v_audit_log with (security_invoker = true) as
select a.id, a.created_at, a.action, a.details, a.actor_id, ap.full_name as actor_name, a.target_id, tp.full_name as target_name
from public.audit_log a
left join public.profiles ap on ap.id = a.actor_id
left join public.profiles tp on tp.id = a.target_id;

create view public.v_credential_queue with (security_invoker = true) as
select c.id, c.user_id, p.full_name, p.role, c.kind, c.status, c.identifier, c.issuing_body, c.registration_year,
       c.file_path, c.review_note, c.metadata, c.created_at
from public.credentials c
join public.profiles p on p.id = c.user_id
where c.status in ('SUBMITTED','NEEDS_MANUAL_REVIEW');

revoke all on public.v_practitioner_shifts, public.v_hospital_shifts, public.v_admin_shifts, public.v_open_shifts,
  public.v_audit_log, public.v_credential_queue from anon, public;
grant select on public.v_practitioner_shifts, public.v_hospital_shifts, public.v_admin_shifts, public.v_open_shifts,
  public.v_audit_log, public.v_credential_queue to authenticated;

-- ---------------------------------------------------------------- RLS & grants for the new tables
alter table public.app_settings        enable row level security;
alter table public.payout_accounts     enable row level security;
alter table public.hospital_wallets    enable row level security;
alter table public.wallet_transactions enable row level security;
alter table public.shift_ratings       enable row level security;
alter table public.reliability_events  enable row level security;
alter table public.notifications       enable row level security;

revoke all on public.app_settings, public.payout_accounts, public.hospital_wallets, public.wallet_transactions,
  public.shift_ratings, public.reliability_events, public.notifications from anon;
revoke insert, update, delete on public.app_settings, public.payout_accounts, public.hospital_wallets,
  public.wallet_transactions, public.shift_ratings, public.reliability_events, public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

create policy settings_admin_select  on public.app_settings for select to authenticated using (public.is_admin());
create policy payout_acct_own        on public.payout_accounts for select to authenticated using (user_id = auth.uid());
create policy payout_acct_admin      on public.payout_accounts for select to authenticated using (public.is_admin());
create policy wallet_own             on public.hospital_wallets for select to authenticated using (hospital_id = auth.uid());
create policy wallet_admin           on public.hospital_wallets for select to authenticated using (public.is_admin());
create policy wallet_tx_own          on public.wallet_transactions for select to authenticated using (hospital_id = auth.uid());
create policy wallet_tx_admin        on public.wallet_transactions for select to authenticated using (public.is_admin());
create policy ratings_party          on public.shift_ratings for select to authenticated using (rater_id = auth.uid() or ratee_id = auth.uid());
create policy ratings_admin          on public.shift_ratings for select to authenticated using (public.is_admin());
create policy reliability_own        on public.reliability_events for select to authenticated using (user_id = auth.uid());
create policy reliability_admin      on public.reliability_events for select to authenticated using (public.is_admin());
create policy notifications_own      on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notifications_mark     on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------- scheduling & realtime (only where available)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('lift-expired-suspensions', '0 * * * *', 'select public.lift_expired_suspensions()');
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;
