-- DEMO DATA — development only. Never run this on a production project.
--
-- Step 1 (in the app): register these accounts at /auth/register, using the role shown and the password
--     Demo@12345678   (same for all; change it later)
--
--   doctor1@mediduty.test      Doctor
--   doctor2@mediduty.test      Doctor
--   nurse1@mediduty.test       Nurse
--   nurse2@mediduty.test       Nurse
--   wardboy1@mediduty.test     Ward Boy / GDA
--   wardboy2@mediduty.test     Ward Boy / GDA
--   hospital1@mediduty.test    Hospital
--   hospital2@mediduty.test    Hospital
--
--   (Turn off "Confirm email" under Authentication -> Sign In / Providers first, or confirm the users in the dashboard.)
--
-- Step 2: paste this whole file into the Supabase SQL Editor and run it. It fills in each profile, adds verified
--     credentials (so they can accept / post shifts straight away) and gives each hospital ₹50,000 of wallet balance.
--     Accounts you did not register are skipped. Safe to run again.
--
-- The credential rows have NO uploaded file (SQL cannot create files in Storage). To see the document flow, upload a real
-- JPG/PNG/PDF from Verification in a fresh account instead.
-- Identifiers below are obviously fake test values, not real registrations.

do $seed$
declare
  r record;
  uid uuid;
  d jsonb;
  c jsonb;
  people jsonb := '[
   {"email":"doctor1@mediduty.test","name":"Dr. Aarav Mehta","city":"Mumbai","addr":"Andheri West, Mumbai","radius":25,"spec":["General Medicine","Emergency"],"phone":"+919800000001",
    "creds":[["COUNCIL_REGISTRATION","TEST-MMC-10001","Maharashtra Medical Council",2016],["DEGREE","MBBS, MD (Medicine)","Mumbai University",2015],["AADHAAR","XXXXXXXX1001",null,null],["PAN","XXXXXX1001A",null,null],["SELFIE",null,null,null]]},
   {"email":"doctor2@mediduty.test","name":"Dr. Priya Nair","city":"Pune","addr":"Kothrud, Pune","radius":30,"spec":["Paediatrics"],"phone":"+919800000002",
    "creds":[["COUNCIL_REGISTRATION","TEST-MMC-10002","Maharashtra Medical Council",2018],["DEGREE","MBBS, DCH","Pune University",2017],["AADHAAR","XXXXXXXX1002",null,null],["PAN","XXXXXX1002B",null,null],["SELFIE",null,null,null]]},
   {"email":"nurse1@mediduty.test","name":"Sunita Patil","city":"Mumbai","addr":"Borivali East, Mumbai","radius":20,"spec":["ICU","Critical Care"],"phone":"+919800000003",
    "creds":[["COUNCIL_REGISTRATION","TEST-MNC-20001","Maharashtra Nursing Council",2019],["DEGREE","B.Sc Nursing","Maharashtra University of Health Sciences",2018],["AADHAAR","XXXXXXXX2001",null,null],["PAN","XXXXXX2001C",null,null]]},
   {"email":"nurse2@mediduty.test","name":"Joseph Thomas","city":"Pune","addr":"Hadapsar, Pune","radius":15,"spec":["Ward Nursing"],"phone":"+919800000004",
    "creds":[["COUNCIL_REGISTRATION","TEST-MNC-20002","Maharashtra Nursing Council",2020],["DEGREE","GNM","Maharashtra Nursing Board",2019],["AADHAAR","XXXXXXXX2002",null,null],["PAN","XXXXXX2002D",null,null]]},
   {"email":"wardboy1@mediduty.test","name":"Ramesh Yadav","city":"Mumbai","addr":"Kurla, Mumbai","radius":15,"spec":["Patient transport","Ward assistance"],"phone":"+919800000005",
    "creds":[["AADHAAR","XXXXXXXX3001",null,null],["PAN","XXXXXX3001E",null,null],["POLICE_CLEARANCE","TEST-PCC-3001","Mumbai Police",2025],["EMERGENCY_CONTACT","Sita Yadav (+919800000010) - Spouse",null,null]]},
   {"email":"wardboy2@mediduty.test","name":"Imran Shaikh","city":"Pune","addr":"Wakad, Pune","radius":15,"spec":["Ward assistance"],"phone":"+919800000006",
    "creds":[["AADHAAR","XXXXXXXX3002",null,null],["PAN","XXXXXX3002F",null,null],["POLICE_CLEARANCE","TEST-PCC-3002","Pune Police",2025],["EMERGENCY_CONTACT","Farida Shaikh (+919800000011) - Mother",null,null],["GDA_BLS","TEST-GDA-3002","Red Cross",2024]]},
   {"email":"hospital1@mediduty.test","name":"Sunrise Multispeciality Hospital","city":"Mumbai","addr":"Link Road, Andheri West, Mumbai","radius":null,"spec":[],"phone":"+919800000007",
    "creds":[["ESTABLISHMENT_LICENSE","TEST-CEA-MH-0001","Maharashtra Health Dept",2022],["GSTIN","27TESTA0001A1Z5","GST registry",null],["PAN","XXXXXX4001G",null,null],["SIGNATORY_LETTER","Authorised signatory: R. Kulkarni",null,null]]},
   {"email":"hospital2@mediduty.test","name":"Lifeline Nursing Home","city":"Pune","addr":"Karve Road, Pune","radius":null,"spec":[],"phone":"+919800000008",
    "creds":[["ESTABLISHMENT_LICENSE","TEST-CEA-MH-0002","Maharashtra Health Dept",2023],["GSTIN","27TESTB0002B1Z6","GST registry",null],["PAN","XXXXXX4002H",null,null],["SIGNATORY_LETTER","Authorised signatory: S. Deshmukh",null,null]]}
  ]'::jsonb;
begin
  for d in select * from jsonb_array_elements(people) loop
    select id into uid from auth.users where lower(email) = d->>'email';
    if uid is null then
      raise notice 'Skipping % (not registered yet)', d->>'email';
      continue;
    end if;
    if not exists (select 1 from public.profiles where id = uid) then
      raise notice 'Skipping % (no profile row; register through the app, not the dashboard)', d->>'email';
      continue;
    end if;

    update public.profiles set
      full_name = d->>'name', city = d->>'city', address = d->>'addr', phone = d->>'phone',
      availability_radius_km = nullif(d->>'radius','')::int,
      specialties = coalesce(array(select jsonb_array_elements_text(d->'spec')), '{}')
    where id = uid;

    delete from public.credentials where user_id = uid and metadata ->> 'demo' = 'true';
    for c in select * from jsonb_array_elements(d->'creds') loop
      insert into public.credentials (user_id, kind, status, identifier, issuing_body, registration_year, provider, review_note, metadata)
      values (uid, (c->>0)::public.credential_kind, 'VERIFIED', c->>1, c->>2, nullif(c->>3,'')::int,
              'demo-seed', 'Demo data', '{"demo": true}'::jsonb);
    end loop;

    if d->>'email' like 'hospital%' then
      -- gives the hospital wallet a balance once; the reference makes re-runs harmless
      perform public.credit_wallet(uid, 50000, 'demo-seed-' || uid::text);
    end if;
    raise notice 'Seeded %', d->>'email';
  end loop;
end
$seed$;

select p.email, p.role, p.full_name, p.verification_status
from public.profiles p where p.email like '%@mediduty.test' order by p.role, p.email;
