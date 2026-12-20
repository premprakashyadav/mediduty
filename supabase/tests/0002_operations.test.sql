-- Behavioural tests for 0002_operations.sql. Run on a SCRATCH database after BOTH migrations:
--   psql -v ON_ERROR_STOP=0 -f supabase/tests/0002_operations.test.sql
-- Run it on a fresh database (not the one 0001's tests ran on). Last query prints the failure count (expect 0).

create table if not exists t_results (label text, ok boolean, info text);
grant all on t_results to public;
create table t_ids  (name text primary key, id uuid);
create table t_vars (name text primary key, val text);
grant all on t_ids, t_vars to public;

create or replace function ck(label text, cond boolean) returns void language plpgsql as
$$ begin insert into t_results values (label, coalesce(cond, false), null); end $$;
create or replace function throws(label text, stmt text) returns void language plpgsql as
$$ begin begin execute stmt; insert into t_results values (label, false, 'expected an error, got none');
   exception when others then insert into t_results values (label, true, sqlerrm); end; end $$;
create or replace function succeeds(label text, stmt text) returns void language plpgsql as
$$ begin begin execute stmt; insert into t_results values (label, true, null);
   exception when others then insert into t_results values (label, false, sqlerrm); end; end $$;
create or replace function as_user(uid uuid) returns void language plpgsql as
$$ begin perform set_config('request.jwt.claim.sub', uid::text, false); execute 'set role authenticated'; end $$;
create or replace function as_anon() returns void language plpgsql as
$$ begin perform set_config('request.jwt.claim.sub', '', false); execute 'set role anon'; end $$;
create or replace function as_super() returns void language plpgsql as
$$ begin execute 'reset role'; perform set_config('request.jwt.claim.sub', '', false); end $$;
create or replace function u(n text) returns uuid language sql immutable as
$$ select ('00000000-0000-0000-0000-000000000' || n)::uuid $$;
create or replace function sid(n text) returns uuid language sql stable as $$ select id from t_ids where name = n $$;
grant execute on function ck(text, boolean), throws(text, text), succeeds(text, text), as_user(uuid), as_anon(), as_super(),
  u(text), sid(text) to public;

-- ------------------------------------------------------------------ fixtures
insert into auth.users (id, email, raw_user_meta_data) values
  (u('2b1'), 'h1@t.test', '{"role":"HOSPITAL","full_name":"Alpha Hospital"}'),
  (u('2b2'), 'h2@t.test', '{"role":"HOSPITAL","full_name":"Beta Hospital"}'),
  (u('2b3'), 'h3@t.test', '{"role":"HOSPITAL","full_name":"Gamma Clinic"}'),
  (u('2d1'), 'd1@t.test', '{"role":"DOCTOR","full_name":"Dr One"}'),
  (u('2d2'), 'd2@t.test', '{"role":"DOCTOR","full_name":"Dr Two"}'),
  (u('2d3'), 'd3@t.test', '{"role":"DOCTOR","full_name":"Dr Unverified"}'),
  (u('2c1'), 'n1@t.test', '{"role":"NURSE","full_name":"Nurse One"}'),
  (u('2a1'), 'w1@t.test', '{"role":"WARD_BOY","full_name":"Ward One"}'),
  (u('2ad'), 'ad@t.test', '{}');
insert into public.profiles (id, role, full_name, email) values (u('2ad'), 'ADMIN', 'Admin', 'ad@t.test');
update public.profiles set verification_status = 'VERIFIED' where id in (u('2b1'), u('2b2'), u('2d1'), u('2d2'), u('2c1'), u('2a1'));
update public.pricing_config set tds_194j_pct = 10 where role_required = 'DOCTOR';   -- exercise the TDS path

-- ------------------------------------------------------------------ wallet credit (service-role function)
select ck('credit_wallet adds funds', public.credit_wallet(u('2b1'), 200000, 'pay_1'));
select ck('credit_wallet is idempotent on the gateway reference', not public.credit_wallet(u('2b1'), 200000, 'pay_1'));
select ck('...and the duplicate did not change the balance', (select balance = 200000 from public.hospital_wallets where hospital_id = u('2b1')));
select throws('credit_wallet rejects non-hospital accounts', format('select public.credit_wallet(%L, 10, %L)', u('2d1'), 'pay_x'));
select throws('credit_wallet rejects non-positive amounts', format('select public.credit_wallet(%L, 0, %L)', u('2b1'), 'pay_y'));
select as_user(u('2b1'));
select throws('clients cannot call credit_wallet', format('select public.credit_wallet(%L, 999999, %L)', u('2b1'), 'pay_z'));
select throws('clients cannot call settle_payout', format('select public.settle_payout(%L, %L, %L)', gen_random_uuid(), 'x', 'y'));
select throws('clients cannot write wallets directly', format('update public.hospital_wallets set balance = 999999999 where hospital_id = %L', u('2b1')));
select as_super();

-- ------------------------------------------------------------------ posting shifts
select as_user(u('2b3'));
select throws('unverified hospital cannot post', $$select public.post_shift('DOCTOR', now() + interval '3 days', now() + interval '3 days 8 hours', 11200)$$);
select as_user(u('2d1'));
select throws('a practitioner cannot post', $$select public.post_shift('DOCTOR', now() + interval '3 days', now() + interval '3 days 8 hours', 11200)$$);
select as_user(u('2b1'));
select throws('shift must start in the future', $$select public.post_shift('DOCTOR', now() - interval '1 hour', now() + interval '7 hours', 11200)$$);
select throws('shift must be at least 1 hour', $$select public.post_shift('DOCTOR', now() + interval '3 days', now() + interval '3 days 30 minutes', 11200)$$);
select throws('shift must be at most 24 hours', $$select public.post_shift('DOCTOR', now() + interval '3 days', now() + interval '4 days 2 hours', 11200)$$);
select throws('rate below minimum is rejected', $$select public.post_shift('DOCTOR', now() + interval '3 days', now() + interval '3 days 8 hours', 50)$$);
select throws('rate above maximum is rejected', $$select public.post_shift('DOCTOR', now() + interval '3 days', now() + interval '3 days 8 hours', 600000)$$);
select throws('ADMIN is not a valid staff type', $$select public.post_shift('ADMIN', now() + interval '3 days', now() + interval '3 days 8 hours', 11200)$$);

insert into t_ids values ('s1', public.post_shift('DOCTOR', now() + interval '3 days', now() + interval '3 days 8 hours', 11200, 'Cardiology', 'ICU cover'));
insert into t_ids values ('sw', public.post_shift('WARD_BOY', now() + interval '3 days', now() + interval '3 days 8 hours', 920));
insert into t_ids values ('sn', public.post_shift('NURSE', now() + interval '3 days', now() + interval '3 days 8 hours', 5600));
select as_super();
select ck('doctor: entered ₹11,200 all-inclusive -> payout ₹10,000, billed stays ₹11,200',
          (select practitioner_net_payout = 10000 and hospital_billed_amount = 11200 from public.shifts where id = sid('s1')));
select ck('ward boy: ₹920 -> payout ₹800 (flat ₹120 margin)',
          (select practitioner_net_payout = 800 and hospital_billed_amount = 920 from public.shifts where id = sid('sw')));
select ck('nurse: ₹5,600 -> payout ₹5,000',
          (select practitioner_net_payout = 5000 and hospital_billed_amount = 5600 from public.shifts where id = sid('sn')));
select ck('posted shift is funded straight from the wallet (escrow locked)',
          (select hospital_payment_status = 'ESCROW_LOCKED' from public.payments where shift_id = sid('s1')));
select ck('wallet debited by the three billed amounts (200000 - 11200 - 920 - 5600)',
          (select balance = 182280 from public.hospital_wallets where hospital_id = u('2b1')));
select ck('ESCROW_LOCK ledger entry is negative', (select amount = -11200 from public.wallet_transactions where shift_id = sid('s1') and kind = 'ESCROW_LOCK'));
select ck('matching verified doctors were notified, nobody else',
          exists (select 1 from public.notifications where user_id = u('2d1') and shift_id = sid('s1') and kind = 'SHIFT_AVAILABLE')
          and exists (select 1 from public.notifications where user_id = u('2d2') and shift_id = sid('s1'))
          and not exists (select 1 from public.notifications where user_id = u('2d3') and shift_id = sid('s1'))   -- unverified
          and not exists (select 1 from public.notifications where user_id = u('2c1') and shift_id = sid('s1'))   -- nurse
          and not exists (select 1 from public.notifications where user_id = u('2b2') and shift_id = sid('s1'))); -- hospital

select as_user(u('2b1'));
insert into t_ids values ('odd', public.post_shift('DOCTOR', now() + interval '6 days', now() + interval '6 days 8 hours', 1000));
select as_super();
select ck('an awkward rate still bills within 2 paise of what the hospital entered',
          (select abs(hospital_billed_amount - 1000) <= 0.02 from public.shifts where id = sid('odd')));

-- unfunded hospital
select as_user(u('2b2'));
insert into t_ids values ('s2', public.post_shift('DOCTOR', now() + interval '3 days 2 hours', now() + interval '3 days 10 hours', 11200));
select as_super();
select ck('hospital with an empty wallet gets an UNPAID_DRAFT', (select hospital_payment_status = 'UNPAID_DRAFT' from public.payments where shift_id = sid('s2')));
select as_user(u('2d1'));
select ck('an unfunded shift is NOT visible to practitioners', not exists (select 1 from public.v_open_shifts where id = sid('s2')));
select as_user(u('2b1'));
select throws('another hospital cannot fund this shift', format('select public.fund_shift(%L)', sid('s2')));
select as_user(u('2b2'));
select throws('fund_shift fails with insufficient balance', format('select public.fund_shift(%L)', sid('s2')));
select as_super();
select ck('top-up for hospital 2', public.credit_wallet(u('2b2'), 50000, 'pay_2'));
select as_user(u('2b2'));
select succeeds('fund_shift succeeds after top-up', format('select public.fund_shift(%L)', sid('s2')));
select as_super();
select ck('now escrow locked', (select hospital_payment_status = 'ESCROW_LOCKED' from public.payments where shift_id = sid('s2')));
select ck('doctors were notified when it became fundable', exists (select 1 from public.notifications where user_id = u('2d1') and shift_id = sid('s2')));

-- ------------------------------------------------------------------ open shift feed
select as_user(u('2d1'));
select ck('doctor sees funded doctor shifts only', (select count(*) = 3 from public.v_open_shifts));   -- s1, s2, odd
select ck('nurse/ward-boy shifts are not in a doctor feed', not exists (select 1 from public.v_open_shifts where id in (sid('sw'), sid('sn'))));
select as_user(u('2c1'));
select ck('nurse sees only the nurse shift', (select count(*) = 1 and bool_and(id = sid('sn')) from public.v_open_shifts));
select as_user(u('2d3'));
select ck('unverified doctor sees no open shifts', (select count(*) = 0 from public.v_open_shifts));
select as_user(u('2b1'));
select ck('hospitals see no open-shift feed', (select count(*) = 0 from public.v_open_shifts));
select as_anon();
select throws('anon cannot read the open feed', 'select * from public.v_open_shifts');
select as_super();
select ck('open feed exposes only the practitioner payout — no billed amount or margin columns',
          not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'v_open_shifts'
                      and column_name in ('hospital_billed_amount','gst_on_margin','tds_194j_deducted','net_platform_revenue')));

-- ------------------------------------------------------------------ accepting
select as_user(u('2c1'));
select throws('wrong role cannot accept', format('select public.accept_shift(%L)', sid('s1')));
select as_user(u('2d3'));
select throws('unverified practitioner cannot accept', format('select public.accept_shift(%L)', sid('s1')));
select as_user(u('2d1'));
select throws('cannot accept an unfunded/unknown shift', format('select public.accept_shift(%L)', gen_random_uuid()));
select succeeds('verified doctor accepts', format('select public.accept_shift(%L)', sid('s1')));
select as_user(u('2d2'));
select throws('a second doctor cannot take the same shift', format('select public.accept_shift(%L)', sid('s1')));
select as_user(u('2d1'));
select throws('overlapping shift is refused', format('select public.accept_shift(%L)', sid('s2')));
select ck('doctor sees an arrival code and ESCROW_FUNDED',
          (select arrival_code ~ '^\d{6}$' and practitioner_payment_status = 'ESCROW_FUNDED' and status = 'CONFIRMED'
             from public.v_practitioner_shifts where id = sid('s1')));
select as_user(u('2b1'));
select ck('hospital sees who was booked', (select practitioner_name = 'Dr One' from public.v_hospital_shifts where id = sid('s1')));
select ck('hospital was notified of the booking', exists (select 1 from public.notifications where user_id = u('2b1') and kind = 'SHIFT_ACCEPTED' and shift_id = sid('s1')));
select as_super();
select ck('hospital view has no arrival_code and no payout columns',
          not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'v_hospital_shifts'
                      and column_name in ('arrival_code','practitioner_net_payout','tds_withheld')));
insert into t_vars select 'code1', arrival_code from public.shifts where id = sid('s1');
select as_user(u('2d2'));
select succeeds('second doctor takes the other shift', format('select public.accept_shift(%L)', sid('s2')));

-- ------------------------------------------------------------------ check-in
select as_user(u('2d1'));
select throws('cannot check in days early', format('select public.check_in(%L)', sid('s1')));
select as_user(u('2d2'));
select throws('cannot check in to someone else''s shift', format('select public.check_in(%L)', sid('s1')));
select as_super();
update public.shifts set starts_at = now() - interval '10 minutes', ends_at = now() + interval '7 hours 50 minutes' where id = sid('s1');
select as_user(u('2d1'));
select succeeds('check-in works inside the window', format('select public.check_in(%L)', sid('s1')));
select as_super();
select ck('shift IN_PROGRESS and payout PENDING_CHECKOUT',
          (select s.status = 'IN_PROGRESS' and s.checkin_at is not null and p.practitioner_payment_status = 'PENDING_CHECKOUT'
             from public.shifts s join public.payments p on p.shift_id = s.id where s.id = sid('s1')));

-- ------------------------------------------------------------------ checkout with arrival code
select as_user(u('2d1'));
select throws('practitioner cannot confirm their own checkout', format('select public.confirm_checkout(%L, %L)', sid('s1'), (select val from t_vars where name = 'code1')));
select as_user(u('2b2'));
select throws('another hospital cannot confirm checkout', format('select public.confirm_checkout(%L, %L)', sid('s1'), (select val from t_vars where name = 'code1')));
select as_user(u('2b1'));
select ck('wrong code is reported, not accepted', public.confirm_checkout(sid('s1'), 'abcdef') = 'WRONG_CODE');
select public.confirm_checkout(sid('s1'), 'abcdef') from generate_series(1, 4);
select ck('after 5 wrong codes checkout is LOCKED — even with the right code',
          public.confirm_checkout(sid('s1'), (select val from t_vars where name = 'code1')) = 'LOCKED');
select as_super();
select ck('failed attempts were counted (not rolled back)', (select code_attempts >= 5 from public.shifts where id = sid('s1')));
update public.shifts set code_attempts = 0 where id = sid('s1');   -- support resets the lock
select as_user(u('2b1'));
select ck('right code completes checkout', public.confirm_checkout(sid('s1'), (select val from t_vars where name = 'code1')) = 'OK');
select as_super();
select ck('shift COMPLETED, payout PROCESSING for net − TDS (10000 − 1000 = 9000)',
          (select s.status = 'COMPLETED' and s.checkout_at is not null and p.practitioner_payment_status = 'PROCESSING_PAYOUT'
                  and p.payout_amount = 9000 from public.shifts s join public.payments p on p.shift_id = s.id where s.id = sid('s1')));
select ck('hospital funds stay in escrow until the payout settles', (select hospital_payment_status = 'ESCROW_LOCKED' from public.payments where shift_id = sid('s1')));
select as_user(u('2d1'));
select ck('doctor sees PROCESSING_PAYOUT and the statutory TDS line',
          (select practitioner_payment_status = 'PROCESSING_PAYOUT' and tds_withheld = 1000 and practitioner_net_payout = 10000
             from public.v_practitioner_shifts where id = sid('s1')));
select ck('doctor was notified of checkout', exists (select 1 from public.notifications where user_id = u('2d1') and kind = 'CHECKOUT_CONFIRMED'));
select as_user(u('2b1'));
select throws('cannot check out twice', format('select public.confirm_checkout(%L, %L)', sid('s1'), (select val from t_vars where name = 'code1')));

-- ------------------------------------------------------------------ payouts (service-role path)
select as_user(u('2d1'));
select throws('clients cannot claim payouts', format('select public.claim_payout(%L)', sid('s1')));
select as_super();
select ck('no payout account -> nothing is sent', public.claim_payout(sid('s1')) is null);
-- (separate statement: a subquery in the same statement would not see the function's own update)
select ck('...and the payout is parked as failed with a clear reason',
          (select payout_failed and failure_reason = 'No payout account on file' from public.payments where shift_id = sid('s1')));
select ck('practitioner was told to add a payout account', exists (select 1 from public.notifications where user_id = u('2d1') and kind = 'PAYOUT_ACCOUNT_NEEDED'));
insert into public.payout_accounts (user_id, method, display_label, provider_fund_account_id, verified)
values (u('2d1'), 'UPI', 'UPI • d1***@upi', 'fa_123', true);
select ck('adding an account un-parks the waiting payout', public.release_waiting_payouts(u('2d1')) = 1);
select ck('claim returns the payout instruction',
          (select (c ->> 'amount')::numeric = 9000 and c ->> 'fund_account_id' = 'fa_123' and c ->> 'method' = 'UPI'
             from (select public.claim_payout(sid('s1')) as c) x));
select ck('a second claim returns nothing (no double payout)', public.claim_payout(sid('s1')) is null);
select public.record_payout_initiated(sid('s1'), 'pout_1');
select ck('settle_payout marks PAID_SAME_DAY + RELEASED_TO_STAFF with the UTR', public.settle_payout(sid('s1'), 'pout_1', 'UTR777'));
select ck('state after settlement',
          (select practitioner_payment_status = 'PAID_SAME_DAY' and hospital_payment_status = 'RELEASED_TO_STAFF' and utr = 'UTR777' and paid_at is not null
             from public.payments where shift_id = sid('s1')));
select ck('settle_payout is idempotent (webhook retries)', not public.settle_payout(sid('s1'), 'pout_1', 'UTR777'));
select ck('a late failure event cannot undo a settled payout', not public.fail_payout(sid('s1'), 'pout_1', 'late failure'));
select ck('payout is audit-logged', exists (select 1 from public.audit_log where action = 'PAYOUT_SETTLED' and target_id = u('2d1')));
select as_user(u('2d1'));
select ck('doctor sees the UTR', (select utr = 'UTR777' from public.v_practitioner_shifts where id = sid('s1')));

-- ------------------------------------------------------------------ ratings & reliability
select as_user(u('2d1'));
select throws('cannot rate a shift that is not completed', format('select public.rate_shift(%L, 5)', sid('s2')));
select succeeds('doctor rates the hospital', format('select public.rate_shift(%L, 5, %L)', sid('s1'), 'Well organised'));
select throws('cannot rate twice', format('select public.rate_shift(%L, 4)', sid('s1')));
select throws('stars must be 1-5', format('select public.rate_shift(%L, 6)', sid('s1')));
select as_user(u('2d2'));
select throws('a non-participant cannot rate', format('select public.rate_shift(%L, 1)', sid('s1')));
select as_user(u('2b1'));
select succeeds('hospital rates the doctor', format('select public.rate_shift(%L, 5)', sid('s1')));
select as_super();
select ck('reliability recomputed: 5★ and 1/1 completed -> 100', (select reliability_score = 100 from public.profiles where id = u('2d1')));
select as_user(u('2d1'));
select ck('doctor sees ratings given and received', (select rating_given = 5 and rating_received = 5 from public.v_practitioner_shifts where id = sid('s1')));
select ck('reliability breakdown (own)', (select avg_rating = 5 and completed = 1 and no_shows = 0 from public.reliability_breakdown()));
select as_user(u('2d2'));
select throws('cannot read another user''s breakdown', format('select * from public.reliability_breakdown(%L)', u('2d1')));
select as_user(u('2ad'));
select ck('admin can read any breakdown', (select completed = 1 from public.reliability_breakdown(u('2d1'))));

-- ------------------------------------------------------------------ withdrawing
select as_user(u('2d2'));
select succeeds('free withdrawal (3 days ahead)', format('select public.withdraw_from_shift(%L)', sid('s2')));
select as_super();
select ck('shift re-opened with no practitioner and no penalty',
          (select s.status = 'OPEN' and s.practitioner_id is null and s.rebroadcast_at is not null and s.arrival_code is null
             and p.practitioner_payment_status is null and p.hospital_payment_status = 'ESCROW_LOCKED'
             from public.shifts s join public.payments p on p.shift_id = s.id where s.id = sid('s2')));
select ck('no reliability penalty for early withdrawal', not exists (select 1 from public.reliability_events where user_id = u('2d2')));
select ck('hospital told; matching doctors re-notified',
          exists (select 1 from public.notifications where user_id = u('2b2') and kind = 'PRACTITIONER_WITHDREW'));

select as_user(u('2b1'));
insert into t_ids values ('s3', public.post_shift('DOCTOR', now() + interval '5 hours', now() + interval '13 hours', 11200));
select as_user(u('2d2'));
select succeeds('doctor 2 accepts a shift starting in 5h', format('select public.accept_shift(%L)', sid('s3')));
select succeeds('late withdrawal is allowed...', format('select public.withdraw_from_shift(%L)', sid('s3')));
select as_super();
select ck('...but recorded as LATE_WITHDRAWAL', exists (select 1 from public.reliability_events where user_id = u('2d2') and kind = 'LATE_WITHDRAWAL'));
select ck('and lowers reliability: 70*4.0/5 + 30*0 = 56', (select reliability_score = 56 from public.profiles where id = u('2d2')));

-- ------------------------------------------------------------------ cancelling
select as_user(u('2b1'));
insert into t_ids values ('s4', public.post_shift('NURSE', now() + interval '10 days', now() + interval '10 days 8 hours', 5600));
select as_super();
insert into t_vars select 'bal_before_cancel', balance::text from public.hospital_wallets where hospital_id = u('2b1');
select as_user(u('2b2'));
select throws('another hospital cannot cancel my shift', format('select public.cancel_shift(%L)', sid('s4')));
select as_user(u('2b1'));
select succeeds('hospital cancels an unassigned shift (any time)', format('select public.cancel_shift(%L, %L)', sid('s4'), 'Plans changed'));
select as_super();
select ck('cancelled shift refunded to the wallet (+5600)',
          (select balance = (select val::numeric from t_vars where name = 'bal_before_cancel') + 5600 from public.hospital_wallets where hospital_id = u('2b1'))
          and (select hospital_payment_status = 'REFUNDED_CANCELLED' from public.payments where shift_id = sid('s4')));

select as_user(u('2b1'));
insert into t_ids values ('s5', public.post_shift('WARD_BOY', now() + interval '2 hours', now() + interval '10 hours', 920));
select as_user(u('2a1'));
select succeeds('ward boy accepts the near-term shift', format('select public.accept_shift(%L)', sid('s5')));
select as_user(u('2b1'));
select throws('assigned shift inside the free-cancel window cannot be self-cancelled', format('select public.cancel_shift(%L)', sid('s5')));
insert into t_ids values ('s6', public.post_shift('NURSE', now() + interval '3 days', now() + interval '3 days 8 hours', 5600));
select as_user(u('2c1'));
select succeeds('nurse accepts a shift 3 days out', format('select public.accept_shift(%L)', sid('s6')));
select as_user(u('2b1'));
select succeeds('assigned shift 3 days out can be cancelled free', format('select public.cancel_shift(%L)', sid('s6')));
select as_super();
select ck('booked nurse was notified of the cancellation', exists (select 1 from public.notifications where user_id = u('2c1') and kind = 'SHIFT_CANCELLED'));
select ck('...and the escrow came back', (select hospital_payment_status = 'REFUNDED_CANCELLED' from public.payments where shift_id = sid('s6')));

-- ------------------------------------------------------------------ no-show
select as_user(u('2b1'));
select throws('cannot mark no-show before the grace period', format('select public.mark_no_show(%L)', sid('s5')));
select throws('cannot mark no-show on a cancelled shift', format('select public.mark_no_show(%L)', sid('s6')));
select as_super();
update public.shifts set starts_at = now() - interval '40 minutes', ends_at = now() + interval '7 hours' where id = sid('s5');
select as_user(u('2b1'));
select succeeds('no-show after the grace period', format('select public.mark_no_show(%L)', sid('s5')));
select as_super();
select ck('shift NO_SHOW, escrow refunded, reliability event recorded',
          (select s.status = 'NO_SHOW' and p.hospital_payment_status = 'REFUNDED_CANCELLED'
             from public.shifts s join public.payments p on p.shift_id = s.id where s.id = sid('s5'))
          and exists (select 1 from public.reliability_events where user_id = u('2a1') and kind = 'NO_SHOW'));
select ck('no-show is audit-logged', exists (select 1 from public.audit_log where action = 'NO_SHOW_MARKED' and target_id = u('2a1')));

-- ------------------------------------------------------------------ disputes
select as_user(u('2b1'));
insert into t_ids values ('s7', public.post_shift('DOCTOR', now() + interval '3 days', now() + interval '3 days 8 hours', 11200));
select as_user(u('2d1'));
select succeeds('d1 accepts s7', format('select public.accept_shift(%L)', sid('s7')));
select as_super();
update public.shifts set starts_at = now() - interval '10 minutes', ends_at = now() + interval '7 hours' where id = sid('s7');
select as_user(u('2d1'));
select succeeds('d1 checks in to s7', format('select public.check_in(%L)', sid('s7')));
select throws('dispute needs a real reason', format('select public.flag_dispute(%L, %L)', sid('s7'), 'bad'));
select as_user(u('2d2'));
select throws('non-participant cannot dispute', format('select public.flag_dispute(%L, %L)', sid('s7'), 'I was not even there at all'));
select as_user(u('2d1'));
select succeeds('practitioner flags a dispute', format('select public.flag_dispute(%L, %L)', sid('s7'), 'Reception refused to confirm my checkout'));
select throws('cannot flag twice', format('select public.flag_dispute(%L, %L)', sid('s7'), 'Reception refused to confirm my checkout'));
select as_user(u('2b1'));
select throws('hospital cannot check out a disputed shift', format('select public.confirm_checkout(%L, %L)', sid('s7'), '000000'));
select ck('hospital sees the dispute reason', (select dispute_reason like 'Reception refused%' from public.v_hospital_shifts where id = sid('s7')));
select throws('hospital cannot resolve disputes', format('select public.admin_resolve_dispute(%L, %L, %L)', sid('s7'), 'RELEASE', 'my decision'));
select as_user(u('2ad'));
select throws('resolution needs a note', format('select public.admin_resolve_dispute(%L, %L, %L)', sid('s7'), 'RELEASE', ''));
select throws('resolution must be RELEASE or REFUND', format('select public.admin_resolve_dispute(%L, %L, %L)', sid('s7'), 'IGNORE', 'whatever note'));
select succeeds('admin releases the payout', format('select public.admin_resolve_dispute(%L, %L, %L)', sid('s7'), 'RELEASE', 'CCTV confirms attendance'));
select as_super();
select ck('RELEASE: shift completed, payout processing, dispute cleared',
          (select s.status = 'COMPLETED' and p.practitioner_payment_status = 'PROCESSING_PAYOUT' and p.payout_amount = 9000 and p.dispute_reason is null
             from public.shifts s join public.payments p on p.shift_id = s.id where s.id = sid('s7')));
select ck('resolution audit-logged', exists (select 1 from public.audit_log where action = 'DISPUTE_RESOLVED_RELEASE'));

-- refund path
select as_user(u('2b1'));
insert into t_ids values ('s8', public.post_shift('DOCTOR', now() + interval '3 days', now() + interval '3 days 8 hours', 11200));
select as_user(u('2d2'));
select succeeds('d2 accepts s8', format('select public.accept_shift(%L)', sid('s8')));
select as_super();
update public.shifts set starts_at = now() - interval '10 minutes', ends_at = now() + interval '7 hours' where id = sid('s8');
select as_user(u('2d2'));
select succeeds('d2 checks in to s8', format('select public.check_in(%L)', sid('s8')));
select as_user(u('2b1'));
select succeeds('hospital flags s8', format('select public.flag_dispute(%L, %L)', sid('s8'), 'Doctor left after one hour'));
select as_user(u('2ad'));
select succeeds('admin refunds the hospital', format('select public.admin_resolve_dispute(%L, %L, %L)', sid('s8'), 'REFUND', 'Left early, confirmed by both'));
select as_super();
select ck('REFUND: shift cancelled and escrow returned',
          (select s.status = 'CANCELLED' and p.hospital_payment_status = 'REFUNDED_CANCELLED' and p.practitioner_payment_status is null
             from public.shifts s join public.payments p on p.shift_id = s.id where s.id = sid('s8')));

-- ------------------------------------------------------------------ failed payout and admin retry
select ck('s7 payout instruction is issued', public.claim_payout(sid('s7')) is not null);
select ck('provider failure parks the payout', public.fail_payout(sid('s7'), 'pout_2', 'Bank rejected the transfer'));
select as_user(u('2ad'));
select ck('admin ledger shows the failure and its reason',
          (select payout_failed and failure_reason = 'Bank rejected the transfer' from public.v_admin_shifts where id = sid('s7')));
select as_user(u('2d1'));
select throws('non-admin cannot retry payouts', format('select public.request_payout_retry(%L)', sid('s7')));
select ck('practitioner still sees PROCESSING_PAYOUT (no failure leaked)',
          (select practitioner_payment_status = 'PROCESSING_PAYOUT' from public.v_practitioner_shifts where id = sid('s7')));
select as_user(u('2ad'));
select succeeds('admin retries the payout', format('select public.request_payout_retry(%L)', sid('s7')));
select throws('retry on a non-failed payout errors', format('select public.request_payout_retry(%L)', sid('s7')));
select as_super();
select ck('retry counted and flags cleared', (select retry_count = 1 and not payout_failed and payout_provider_ref is null from public.payments where shift_id = sid('s7')));
select ck('claim works again after the retry', (select (c ->> 'retry_count')::int = 1 from (select public.claim_payout(sid('s7')) as c) x));
select ck('retry audit-logged', exists (select 1 from public.audit_log where action = 'PAYOUT_RETRY_REQUESTED'));

-- ------------------------------------------------------------------ admin user list
select as_user(u('2ad'));
select ck('admin lists users (never admins)', (select count(*) = 8 and bool_and(role <> 'ADMIN') from public.admin_list_users(null, null, null, null, 100, 0)));
select ck('search by name', (select count(*) = 1 and max(full_name) = 'Dr One' from public.admin_list_users('dr one')));
select ck('filter by role', (select count(*) = 1 from public.admin_list_users(null, 'NURSE')));
select ck('filter by verification', (select count(*) = 2 from public.admin_list_users(null, null, null, 'NOT_STARTED')));   -- Dr Unverified, Gamma Clinic
select ck('total_count supports paging', (select max(total_count) = 8 and count(*) = 3 from public.admin_list_users(null, null, null, null, 3, 0)));
select ck('search text is treated as data, not SQL', (select count(*) = 0 from public.admin_list_users($$x' or 1=1 --$$)));
select as_user(u('2d1'));
select throws('non-admin cannot list users', 'select * from public.admin_list_users()');

-- ------------------------------------------------------------------ RLS on the new tables
select as_super();
insert into public.credentials (user_id, kind, status, file_path) values (u('2d3'), 'DEGREE', 'SUBMITTED', u('2d3')::text || '/degree.pdf');
select as_user(u('2d1'));
select ck('practitioner cannot see any wallet', (select count(*) = 0 from public.hospital_wallets) and (select count(*) = 0 from public.wallet_transactions));
select ck('practitioner sees only their own payout account', (select count(*) = 1 and bool_and(user_id = u('2d1')) from public.payout_accounts));
select throws('practitioner cannot write a payout account', format('insert into public.payout_accounts values (%L, %L, %L, %L, true)', u('2d1'), 'UPI', 'x', 'fa_evil'));
select throws('practitioner cannot edit their payout account', 'update public.payout_accounts set provider_fund_account_id = ''fa_evil''');
select ck('ratings visible only to parties', (select count(*) > 0 and bool_and(rater_id = u('2d1') or ratee_id = u('2d1')) from public.shift_ratings));
select throws('ratings cannot be written directly', format('insert into public.shift_ratings (shift_id, rater_id, ratee_id, stars) values (%L, %L, %L, 5)', sid('s1'), u('2d1'), u('2b1')));
select ck('notifications are private', (select count(*) > 0 and bool_and(user_id = u('2d1')) from public.notifications));
select throws('notification text cannot be edited', 'update public.notifications set title = ''hacked''');
select ck('app_settings hidden from non-admins', (select count(*) = 0 from public.app_settings));
select ck('audit log hidden from non-admins', (select count(*) = 0 from public.v_audit_log));
select ck('credential queue hidden from non-admins', (select count(*) = 0 from public.v_credential_queue));
select succeeds('mark notifications read', 'select public.mark_notifications_read()');
select ck('...all of mine are read', (select count(*) = 0 from public.notifications where read_at is null));
select as_user(u('2d2'));
select ck('d2''s notifications were not marked by d1', (select count(*) > 0 from public.notifications where read_at is null));
select as_user(u('2b1'));
select ck('hospital sees only its own wallet', (select count(*) = 1 and bool_and(hospital_id = u('2b1')) from public.hospital_wallets));
select ck('hospital sees only its own ledger', (select count(*) > 0 and bool_and(hospital_id = u('2b1')) from public.wallet_transactions));
select as_user(u('2ad'));
select ck('admin sees everything: wallets', (select count(*) = 2 from public.hospital_wallets));
select ck('admin sees the audit trail with actor names', (select count(*) > 0 and bool_or(actor_name = 'Admin') from public.v_audit_log));
select ck('admin sees the credential review queue', (select count(*) = 1 and max(full_name) = 'Dr Unverified' from public.v_credential_queue));
select ck('admin can read app settings', (select count(*) = 6 from public.app_settings));
select as_anon();
select throws('anon cannot read wallets', 'select * from public.hospital_wallets');
select throws('anon cannot read notifications', 'select * from public.notifications');

-- ------------------------------------------------------------------ suspension (rewritten in 0002): wallet refunds + notifications
select as_user(u('2ad'));
select succeeds('admin blacklists hospital 2', format('select public.suspend_account(%L, %L, %L)', u('2b2'), 'Hospital Non-Payment/Misconduct', 'PERMANENT'));
select as_super();
select ck('hospital 2''s open shift was cancelled and its escrow returned to the wallet',
          (select s.status = 'CANCELLED' and p.hospital_payment_status = 'REFUNDED_CANCELLED'
             from public.shifts s join public.payments p on p.shift_id = s.id where s.id = sid('s2')));
select as_user(u('2b2'));
select throws('suspended hospital cannot post shifts', $$select public.post_shift('DOCTOR', now() + interval '3 days', now() + interval '3 days 8 hours', 11200)$$);
select throws('suspended hospital cannot fund shifts', format('select public.fund_shift(%L)', sid('s2')));
select as_user(u('2d3'));
select ck('(sanity) unverified practitioner still sees nothing', (select count(*) = 0 from public.v_practitioner_shifts));

select as_super();
-- practitioner suspension notifies the hospital and re-broadcasts
select as_user(u('2b1'));
insert into t_ids values ('s9', public.post_shift('DOCTOR', now() + interval '4 days', now() + interval '4 days 8 hours', 11200));
select as_user(u('2d2'));
select succeeds('d2 books s9', format('select public.accept_shift(%L)', sid('s9')));
select as_user(u('2ad'));
select succeeds('admin suspends d2 for 7 days', format('select public.suspend_account(%L, %L, %L)', u('2d2'), 'Repeated No-Shows', '7_DAYS'));
select as_super();
select ck('d2''s booked shift re-opened', (select status = 'OPEN' and practitioner_id is null from public.shifts where id = sid('s9')));
select ck('hospital told that its booked practitioner is unavailable',
          exists (select 1 from public.notifications where user_id = u('2b1') and kind = 'PRACTITIONER_WITHDREW' and shift_id = sid('s9')));
-- Both doctors heard about s9 when it was first posted. The rebroadcast must reach d1 again but skip the suspended d2.
select ck('rebroadcast re-notifies other doctors (d1: 2 alerts) but not the suspended one (d2: still only the original)',
          (select count(*) = 2 from public.notifications where user_id = u('2d1') and kind = 'SHIFT_AVAILABLE' and shift_id = sid('s9'))
          and (select count(*) = 1 from public.notifications where user_id = u('2d2') and kind = 'SHIFT_AVAILABLE' and shift_id = sid('s9')));

-- ------------------------------------------------------------------ money conservation
select as_super();
select ck('MONEY IS CONSERVED: wallet balances + live escrow + released funds = total top-ups',
          (select coalesce(sum(balance), 0) from public.hospital_wallets)
          + (select coalesce(sum(s.hospital_billed_amount), 0) from public.shifts s join public.payments p on p.shift_id = s.id
              where p.hospital_payment_status in ('ESCROW_LOCKED','RELEASED_TO_STAFF'))
          = (select coalesce(sum(amount), 0) from public.wallet_transactions where kind = 'TOPUP'));
select ck('every wallet''s last ledger balance matches its balance',
          not exists (select 1 from public.hospital_wallets w
                       where w.balance is distinct from (select balance_after from public.wallet_transactions t
                                                          where t.hospital_id = w.hospital_id order by t.id desc limit 1)));
select ck('no wallet ever went negative', not exists (select 1 from public.hospital_wallets where balance < 0));

-- ------------------------------------------------------------------ report
select as_super();
select case when ok then 'PASS' else 'FAIL' end as result, label, case when ok then '' else coalesce(info, '') end as detail
from t_results order by ok, label;
select count(*) filter (where not ok) as failures, count(*) as total from t_results;
