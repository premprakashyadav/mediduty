-- Behavioural tests for 0001_init.sql. Run against a scratch database (NOT production):
--   psql -v ON_ERROR_STOP=0 -f supabase/tests/0001_init.test.sql
-- Requires the migration to be applied first. On Supabase, `anon`, `authenticated` and `service_role` already exist.
-- Prints one row per check; the last query returns the number of failures (expect 0).

create table t_results (label text, ok boolean, info text);
grant all on t_results to public;

create function ck(label text, cond boolean) returns void language plpgsql as
$$ begin insert into t_results values (label, coalesce(cond, false), null); end $$;

-- expects `stmt` to raise
create function throws(label text, stmt text) returns void language plpgsql as
$$ begin
  begin execute stmt; insert into t_results values (label, false, 'expected an error, got none');
  exception when others then insert into t_results values (label, true, sqlerrm);
  end;
end $$;

-- expects `stmt` to succeed
create function succeeds(label text, stmt text) returns void language plpgsql as
$$ begin
  begin execute stmt; insert into t_results values (label, true, null);
  exception when others then insert into t_results values (label, false, sqlerrm);
  end;
end $$;

create function as_user(uid uuid) returns void language plpgsql as
$$ begin perform set_config('request.jwt.claim.sub', uid::text, false); execute 'set role authenticated'; end $$;
create function as_anon() returns void language plpgsql as
$$ begin perform set_config('request.jwt.claim.sub', '', false); execute 'set role anon'; end $$;
create function as_super() returns void language plpgsql as
$$ begin execute 'reset role'; perform set_config('request.jwt.claim.sub', '', false); end $$;
grant execute on function ck(text, boolean), throws(text, text), succeeds(text, text), as_user(uuid), as_anon(), as_super() to public;

-- ------------------------------------------------------------------ fixtures
\set d1 '00000000-0000-0000-0000-0000000000d1'
\set d2 '00000000-0000-0000-0000-0000000000d2'
\set w1 '00000000-0000-0000-0000-0000000000a1'
\set h1 '00000000-0000-0000-0000-0000000000b1'
\set adm '00000000-0000-0000-0000-0000000000ad'
\set evil '00000000-0000-0000-0000-0000000000ee'
\set norole '00000000-0000-0000-0000-0000000000ff'

insert into auth.users (id, email, raw_user_meta_data) values
  (:'d1',  'd1@t.test', '{"role":"DOCTOR","full_name":"Dr One"}'),
  (:'d2',  'd2@t.test', '{"role":"DOCTOR","full_name":"Dr Two"}'),
  (:'w1',  'w1@t.test', '{"role":"WARD_BOY","full_name":"Ward Boy One"}'),
  (:'h1',  'h1@t.test', '{"role":"HOSPITAL","full_name":"City Hospital"}'),
  (:'evil','e@t.test',  '{"role":"ADMIN","full_name":"Mallory"}'),
  (:'norole','n@t.test','{}'),
  (:'adm', 'a@t.test',  '{}');
insert into public.profiles (id, role, full_name, email) values (:'adm', 'ADMIN', 'Admin', 'a@t.test');

select ck('signup trigger: 4 self-serve profiles + provisioned admin',
          (select count(*) from public.profiles) = 5);
select ck('signup with role=ADMIN in metadata does NOT create a profile',
          not exists (select 1 from public.profiles where id = :'evil'));
select ck('signup with no role creates no profile',
          not exists (select 1 from public.profiles where id = :'norole'));

-- 0002 sets every TDS rate to 0 (no unconfirmed tax assumption). These tests exercise the TDS maths, so enable it here.
update public.pricing_config set tds_194j_pct = 10 where role_required = 'DOCTOR';

-- shifts: s1 doctor future (confirmed), s2 ward boy future (confirmed), s3 doctor past (completed, paid)
insert into public.shifts (id, hospital_id, practitioner_id, role_required, status, starts_at, ends_at, practitioner_net_payout) values
  ('10000000-0000-0000-0000-000000000001', :'h1', :'d1', 'DOCTOR',   'CONFIRMED', now() + interval '2 days', now() + interval '2 days 8 hours', 10000),
  ('10000000-0000-0000-0000-000000000002', :'h1', :'w1', 'WARD_BOY', 'CONFIRMED', now() + interval '1 day',  now() + interval '1 day 8 hours',  800),
  ('10000000-0000-0000-0000-000000000003', :'h1', :'d1', 'DOCTOR',   'COMPLETED', now() - interval '3 days', now() - interval '3 days' + interval '8 hours', 5000);
insert into public.payments (shift_id, practitioner_payment_status, hospital_payment_status, utr, paid_at) values
  ('10000000-0000-0000-0000-000000000001', 'ESCROW_FUNDED', 'ESCROW_LOCKED', null, null),
  ('10000000-0000-0000-0000-000000000002', 'ESCROW_FUNDED', 'ESCROW_LOCKED', null, null),
  ('10000000-0000-0000-0000-000000000003', 'PAID_SAME_DAY', 'RELEASED_TO_STAFF', 'UTR123', now() - interval '3 days');

-- ------------------------------------------------------------------ silent-margin pricing
select ck('doctor ₹10,000 payout -> hospital billed ₹11,200 (12% silent margin)',
          (select hospital_billed_amount = 11200.00 from public.shifts where id = '10000000-0000-0000-0000-000000000001'));
select ck('doctor GST on margin = 1200*18/118 = 183.05',
          (select gst_on_margin = 183.05 from public.shifts where id = '10000000-0000-0000-0000-000000000001'));
select ck('doctor TDS 194J = 10% of payout = 1000.00',
          (select tds_194j_deducted = 1000.00 from public.shifts where id = '10000000-0000-0000-0000-000000000001'));
select ck('doctor net platform revenue = 1200 - 183.05 = 1016.95',
          (select net_platform_revenue = 1016.95 from public.shifts where id = '10000000-0000-0000-0000-000000000001'));
select ck('ward boy ₹800 payout -> billed ₹920 (flat ₹120 silent margin)',
          (select hospital_billed_amount = 920.00 and net_platform_revenue = 101.69 and tds_194j_deducted = 0
             from public.shifts where id = '10000000-0000-0000-0000-000000000002'));
select throws('payout must be positive', $$update public.shifts set practitioner_net_payout = 0 where id = '10000000-0000-0000-0000-000000000001'$$);

-- updating the payout re-derives the billed amount
update public.shifts set practitioner_net_payout = 20000 where id = '10000000-0000-0000-0000-000000000001';
select ck('changing payout recomputes billed amount (20000 -> 22400)',
          (select hospital_billed_amount = 22400.00 from public.shifts where id = '10000000-0000-0000-0000-000000000001'));
update public.shifts set practitioner_net_payout = 10000 where id = '10000000-0000-0000-0000-000000000001';

-- ------------------------------------------------------------------ commission is invisible to customers
select ck('practitioner view has NO billed/margin/gst/tds/revenue columns',
          not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'v_practitioner_shifts'
                        and column_name in ('hospital_billed_amount','gst_on_margin','tds_194j_deducted','net_platform_revenue')));
select ck('hospital view has NO payout/margin/gst/tds/revenue columns',
          not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'v_hospital_shifts'
                        and column_name in ('practitioner_net_payout','gst_on_margin','tds_194j_deducted','net_platform_revenue')));

select as_user(:'d1');
select ck('doctor sees only own shifts in practitioner view (2)', (select count(*) from public.v_practitioner_shifts) = 2);
select ck('doctor sees net payout 10000 for s1',
          (select practitioner_net_payout = 10000 from public.v_practitioner_shifts where id = '10000000-0000-0000-0000-000000000001'));
select ck('doctor sees UTR on paid shift',
          (select utr = 'UTR123' from public.v_practitioner_shifts where id = '10000000-0000-0000-0000-000000000003'));
select ck('doctor cannot read base shifts table (RLS)', (select count(*) from public.shifts) = 0);
select ck('doctor cannot read payments table', (select count(*) from public.payments) = 0);
select ck('doctor cannot read pricing_config (margin rates)', (select count(*) from public.pricing_config) = 0);
select ck('doctor cannot read audit_log', (select count(*) from public.audit_log) = 0);
select ck('doctor sees zero rows in the admin view', (select count(*) from public.v_admin_shifts) = 0);
select ck('doctor sees zero rows in the hospital view', (select count(*) from public.v_hospital_shifts) = 0);
select throws('doctor cannot insert shifts', $$insert into public.shifts (hospital_id, role_required, starts_at, ends_at, practitioner_net_payout) values ('00000000-0000-0000-0000-0000000000b1','DOCTOR',now(),now()+interval '1 hour',1)$$);
select throws('doctor cannot update payout', $$update public.shifts set practitioner_net_payout = 999999$$);

select as_user(:'d2');
select ck('another doctor sees none of d1''s shifts', (select count(*) from public.v_practitioner_shifts) = 0);

select as_user(:'h1');
select ck('hospital sees its 3 shifts', (select count(*) from public.v_hospital_shifts) = 3);
select ck('hospital sees billed 11200 (all-inclusive) for s1',
          (select hospital_billed_amount = 11200 from public.v_hospital_shifts where id = '10000000-0000-0000-0000-000000000001'));
select ck('hospital sees zero rows in the practitioner view', (select count(*) from public.v_practitioner_shifts) = 0);
select ck('hospital cannot read base shifts', (select count(*) from public.shifts) = 0);

select as_anon();
select throws('anon cannot read practitioner view', 'select * from public.v_practitioner_shifts');
select throws('anon cannot read hospital view', 'select * from public.v_hospital_shifts');
select throws('anon cannot read profiles', 'select * from public.profiles');

select as_user(:'adm');
select ck('admin sees all 3 shifts in admin ledger', (select count(*) from public.v_admin_shifts) = 3);
select ck('admin ledger has full breakdown for s1',
          (select hospital_billed_amount = 11200 and practitioner_net_payout = 10000 and gst_on_margin = 183.05
                  and tds_194j_deducted = 1000 and net_platform_revenue = 1016.95
             from public.v_admin_shifts where id = '10000000-0000-0000-0000-000000000001'));
select ck('admin can read pricing_config', (select count(*) from public.pricing_config) = 4);

-- ------------------------------------------------------------------ profiles: no self-escalation
select as_user(:'d1');
select succeeds('user may edit own full_name', $$update public.profiles set full_name = 'Dr Uno' where id = '00000000-0000-0000-0000-0000000000d1'$$);
select throws('user cannot change own role', $$update public.profiles set role = 'ADMIN' where id = '00000000-0000-0000-0000-0000000000d1'$$);
select throws('user cannot change own account_status', $$update public.profiles set account_status = 'ACTIVE' where id = '00000000-0000-0000-0000-0000000000d1'$$);
select throws('user cannot mark self VERIFIED', $$update public.profiles set verification_status = 'VERIFIED' where id = '00000000-0000-0000-0000-0000000000d1'$$);
select throws('user cannot raise own reliability score', $$update public.profiles set reliability_score = 100 where id = '00000000-0000-0000-0000-0000000000d1'$$);
select ck('user cannot read other profiles', (select count(*) from public.profiles where id <> '00000000-0000-0000-0000-0000000000d1') = 0);
select throws('user cannot insert a profile', $$insert into public.profiles (id, role) values (gen_random_uuid(), 'ADMIN')$$);
select as_super();
select ck('own name edit took effect', (select full_name = 'Dr Uno' from public.profiles where id = :'d1'));

-- ------------------------------------------------------------------ credentials & verification roll-up
select as_user(:'w1');
select throws('client cannot self-create an AADHAAR credential', $$insert into public.credentials (user_id, kind, status) values ('00000000-0000-0000-0000-0000000000a1','AADHAAR','VERIFIED')$$);
select throws('client cannot self-create a PAN credential', $$insert into public.credentials (user_id, kind) values ('00000000-0000-0000-0000-0000000000a1','PAN')$$);
select throws('client cannot self-verify a document', $$insert into public.credentials (user_id, kind, status, file_path) values ('00000000-0000-0000-0000-0000000000a1','POLICE_CLEARANCE','VERIFIED','00000000-0000-0000-0000-0000000000a1/x.pdf')$$);
select throws('client cannot upload a document under someone else''s folder', $$insert into public.credentials (user_id, kind, file_path) values ('00000000-0000-0000-0000-0000000000a1','POLICE_CLEARANCE','00000000-0000-0000-0000-0000000000d1/x.pdf')$$);
select throws('client cannot create a credential for another user', $$insert into public.credentials (user_id, kind) values ('00000000-0000-0000-0000-0000000000d1','DEGREE')$$);
select succeeds('client can upload own police clearance (SUBMITTED)', $$insert into public.credentials (user_id, kind, file_path) values ('00000000-0000-0000-0000-0000000000a1','POLICE_CLEARANCE','00000000-0000-0000-0000-0000000000a1/pcc.pdf')$$);
select succeeds('client can save an emergency contact', $$insert into public.credentials (user_id, kind, metadata) values ('00000000-0000-0000-0000-0000000000a1','EMERGENCY_CONTACT','{"name":"Asha","phone":"+919800000000","relation":"Sister"}')$$);
select throws('client cannot update a credential', $$update public.credentials set status = 'VERIFIED'$$);
select throws('client cannot delete a credential', $$delete from public.credentials$$);
select as_super();
select ck('emergency contact is auto-accepted', (select status = 'VERIFIED' from public.credentials where user_id = :'w1' and kind = 'EMERGENCY_CONTACT'));
select ck('ward boy is IN_PROGRESS with 2 of 4 items present', (select verification_status = 'IN_PROGRESS' from public.profiles where id = :'w1'));

-- the Edge Function (service role) records provider-verified identity checks
insert into public.credentials (user_id, kind, status, identifier, provider) values
  (:'w1', 'AADHAAR', 'VERIFIED', 'XXXX-XXXX-1234', 'mock'),
  (:'w1', 'PAN',     'VERIFIED', 'AAXXXXXX4F',     'mock');
select ck('all 4 items present, police clearance not yet reviewed -> PENDING_REVIEW',
          (select verification_status = 'PENDING_REVIEW' from public.profiles where id = :'w1'));

select as_user(:'w1');
select throws('non-admin cannot review credentials', $$select public.review_credential(id, 'VERIFIED') from public.credentials where kind = 'POLICE_CLEARANCE'$$);
select throws('non-admin cannot call recompute_verification', $$select public.recompute_verification('00000000-0000-0000-0000-0000000000a1')$$);

select as_user(:'adm');
select throws('admin must give a note to reject', $$select public.review_credential(id, 'REJECTED') from public.credentials where kind = 'POLICE_CLEARANCE'$$);
select succeeds('admin can approve the police clearance', $$select public.review_credential(id, 'VERIFIED', 'Looks genuine') from public.credentials where kind = 'POLICE_CLEARANCE'$$);
select as_super();
select ck('all required items verified -> profile VERIFIED', (select verification_status = 'VERIFIED' from public.profiles where id = :'w1'));
select ck('approval written to audit log', exists (select 1 from public.audit_log where action = 'CREDENTIAL_VERIFIED' and target_id = :'w1'));

-- a later rejected re-upload flips the profile back
insert into public.credentials (user_id, kind, status, review_note) values (:'w1', 'PAN', 'REJECTED', 'name mismatch');
select ck('a newer REJECTED credential removes VERIFIED status', (select verification_status = 'REJECTED' from public.profiles where id = :'w1'));

-- ------------------------------------------------------------------ private storage
select as_user(:'d1');
select succeeds('user can upload under own folder', $$insert into storage.objects (bucket_id, name) values ('credentials','00000000-0000-0000-0000-0000000000d1/degree.pdf')$$);
select throws('user cannot upload under another folder', $$insert into storage.objects (bucket_id, name) values ('credentials','00000000-0000-0000-0000-0000000000d2/degree.pdf')$$);
select as_user(:'d2');
select ck('another user cannot see d1''s file', (select count(*) from storage.objects) = 0);
select as_user(:'adm');
select ck('admin can see the file', (select count(*) from storage.objects) = 1);
select as_super();
select ck('credentials bucket is private', (select public = false from storage.buckets where id = 'credentials'));

-- ------------------------------------------------------------------ suspension
select as_user(:'d1');
select throws('non-admin cannot suspend', $$select public.suspend_account('00000000-0000-0000-0000-0000000000d2', 'x', '7_DAYS')$$);
select as_user(:'adm');
select throws('suspension needs a reason', $$select public.suspend_account('00000000-0000-0000-0000-0000000000d1', '  ', '7_DAYS')$$);
select throws('suspension needs a valid duration', $$select public.suspend_account('00000000-0000-0000-0000-0000000000d1', 'Fake/Expired License', '1_YEAR')$$);
select throws('admins cannot be suspended', $$select public.suspend_account('00000000-0000-0000-0000-0000000000ad', 'oops', 'PERMANENT')$$);

select succeeds('admin suspends practitioner for 7 days', $$select public.suspend_account('00000000-0000-0000-0000-0000000000d1', 'Repeated No-Shows', '7_DAYS')$$);
select as_super();
select ck('profile is SUSPENDED with reason and ~7 day end',
          (select account_status = 'SUSPENDED' and suspension_reason = 'Repeated No-Shows'
                  and suspended_until between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour'
             from public.profiles where id = :'d1'));
select ck('upcoming unstarted shift is released and re-opened (rebroadcast)',
          (select status = 'OPEN' and practitioner_id is null and rebroadcast_at is not null
             from public.shifts where id = '10000000-0000-0000-0000-000000000001'));
select ck('released shift keeps hospital escrow but clears practitioner payment status',
          (select hospital_payment_status = 'ESCROW_LOCKED' and practitioner_payment_status is null
             from public.payments where shift_id = '10000000-0000-0000-0000-000000000001'));
select ck('completed past shift is untouched',
          (select practitioner_id = :'d1' and status = 'COMPLETED' from public.shifts where id = '10000000-0000-0000-0000-000000000003'));
select ck('suspension is audit-logged with shifts_affected = 1',
          exists (select 1 from public.audit_log where action = 'ACCOUNT_SUSPENDED' and target_id = :'d1'
                    and (details ->> 'shifts_affected')::int = 1 and details ->> 'reason' = 'Repeated No-Shows'));

select as_user(:'d1');
select ck('suspended user is not active', not public.account_is_active());
select ck('suspended user sees no shifts at all', (select count(*) from public.v_practitioner_shifts) = 0);
select throws('suspended user cannot upload documents', $$insert into public.credentials (user_id, kind, file_path) values ('00000000-0000-0000-0000-0000000000d1','DEGREE','00000000-0000-0000-0000-0000000000d1/d.pdf')$$);
select throws('suspended user cannot upload to storage', $$insert into storage.objects (bucket_id, name) values ('credentials','00000000-0000-0000-0000-0000000000d1/again.pdf')$$);
select as_user(:'h1');
select ck('hospital no longer shows the suspended practitioner on the re-opened shift',
          (select practitioner_name is null from public.v_hospital_shifts where id = '10000000-0000-0000-0000-000000000001'));

select as_user(:'adm');
select succeeds('admin reinstates', $$select public.reinstate_account('00000000-0000-0000-0000-0000000000d1', 'Appeal accepted')$$);
select throws('reinstating an active account errors', $$select public.reinstate_account('00000000-0000-0000-0000-0000000000d1')$$);
select as_super();
select ck('profile ACTIVE again, reason cleared',
          (select account_status = 'ACTIVE' and suspension_reason is null and suspended_until is null from public.profiles where id = :'d1'));
select ck('reinstatement is audit-logged', exists (select 1 from public.audit_log where action = 'ACCOUNT_REINSTATED' and target_id = :'d1'));
select as_user(:'d1');
select ck('reinstated doctor can see history again (completed shift)', (select count(*) from public.v_practitioner_shifts) = 1);

-- hospital suspension: cancels upcoming shifts and refunds escrow
select as_user(:'adm');
select succeeds('admin blacklists hospital permanently', $$select public.suspend_account('00000000-0000-0000-0000-0000000000b1', 'Hospital Non-Payment/Misconduct', 'PERMANENT')$$);
select as_super();
select ck('hospital suspended with NULL end (permanent)', (select account_status = 'SUSPENDED' and suspended_until is null from public.profiles where id = :'h1'));
select ck('hospital upcoming shifts s1 and s2 are CANCELLED',
          (select count(*) = 2 from public.shifts where hospital_id = :'h1' and status = 'CANCELLED'));
select ck('their escrow is REFUNDED_CANCELLED',
          (select count(*) = 2 from public.payments where hospital_payment_status = 'REFUNDED_CANCELLED'));
select ck('past released payment is untouched',
          (select hospital_payment_status = 'RELEASED_TO_STAFF' from public.payments where shift_id = '10000000-0000-0000-0000-000000000003'));
select as_user(:'h1');
select ck('suspended hospital sees nothing', (select count(*) from public.v_hospital_shifts) = 0);
select as_user(:'w1');
select ck('ward boy sees the cancelled shift as CANCELLED, not lost',
          (select status = 'CANCELLED' from public.v_practitioner_shifts where id = '10000000-0000-0000-0000-000000000002'));

-- timed suspension expiry
select as_super();
update public.profiles set account_status = 'SUSPENDED', suspension_reason = 't', suspended_at = now() - interval '8 days',
       suspended_until = now() - interval '1 hour' where id = :'d2';
select as_user(:'d2');
select ck('expired timed suspension no longer blocks, even before the cleanup job', public.account_is_active());
select throws('clients cannot run the cleanup job', 'select public.lift_expired_suspensions()');
select as_super();
select ck('cleanup job lifts exactly 1 expired suspension', public.lift_expired_suspensions() = 1);
select ck('...and flips the profile back to ACTIVE', (select account_status = 'ACTIVE' from public.profiles where id = :'d2'));
select ck('...and logs SUSPENSION_EXPIRED', exists (select 1 from public.audit_log where action = 'SUSPENSION_EXPIRED' and target_id = :'d2'));

-- ------------------------------------------------------------------ report
select as_super();
select case when ok then 'PASS' else 'FAIL' end as result, label, case when ok then '' else coalesce(info, '') end as detail
from t_results order by ok, label;
select count(*) filter (where not ok) as failures, count(*) as total from t_results;
