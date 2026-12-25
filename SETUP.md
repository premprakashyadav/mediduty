# MediDuty — manual setup (first run, ~45 minutes)

You need: **Node.js 24 LTS or newer** (Capacitor 9 requires it; check with `node -v`), a free Supabase account, and (for native apps later) Android Studio / Xcode.
Start with the MOCK providers: no Razorpay or KYC account is needed to try the whole flow.

## 1. Install
```bash
unzip MediDuty.zip && cd mediduty
npm install
npm install -g supabase        # or: npx supabase <command> everywhere below
```

## 2. Create the Supabase project
1. supabase.com -> New project. Choose the **Mumbai (ap-south-1)** region (Indian data residency). Save the database password.
2. Project Settings -> API: copy the **Project URL**, the **anon public key**, and the **Project ref** (the part before `.supabase.co`).
3. Put URL and anon key in BOTH `src/environments/environment.ts` and `src/environments/environment.prod.ts`
   (`supabaseUrl`, `supabaseAnonKey`). Never put the service-role key in these files.
4. Edit `supportEmail`, `supportPhone` and `platform` (legal name, GSTIN, address) in the same files.

## 3. Apply the database
```bash
supabase login
supabase link --project-ref <your-project-ref>
supabase db push
```
This applies `supabase/migrations/0001_init.sql` and `0002_operations.sql`.
(No CLI? Open Dashboard -> SQL Editor and run the two files in that order.)

Dashboard checks:
- Database -> Extensions: enable **pg_cron** and **pg_net** (needed for step 7).
- Database -> Replication: confirm `notifications` is in the `supabase_realtime` publication (the migration does this).
- Authentication -> Providers: Email on. For OTP login enable **Phone** and connect an SMS provider (Twilio / MessageBird).
  For development you can skip Phone and use email + password.
- Authentication -> URL Configuration: Site URL = `http://localhost:4200` for now; add your production domain later,
  plus `.../auth/reset-password` as a redirect URL (needed by the password-reset email).

## 4. Deploy the Edge Functions (mock providers, development only)
```bash
supabase secrets set KYC_PROVIDER=mock ALLOW_MOCK_KYC=true
supabase secrets set PAYMENT_PROVIDER=mock ALLOW_MOCK_PAYMENTS=true
supabase functions deploy verify-credential save-payout-account wallet-topup process-payouts
supabase functions deploy payout-webhook payment-webhook --no-verify-jwt
```
Mock mode: Aadhaar OTP is `123456`, any registration number "verifies", wallet top-ups credit instantly and payouts
settle instantly. **Never set the two ALLOW_MOCK_* values in production** — the functions refuse to run mocks without them.

## 5. Create the first admin
Admins cannot sign up through the app.
1. Dashboard -> Authentication -> Users -> Add user (email + password, tick auto-confirm).
2. SQL Editor, using that user's UUID:
```sql
insert into public.profiles (id, role, full_name, email)
values ('<auth user uuid>', 'ADMIN', 'Platform Admin', '<email>');
```
(If a profile row already exists for that user, run `update public.profiles set role='ADMIN' where id='<uuid>';` instead.)

## 6. Run the app
```bash
npm start            # http://localhost:4200
```
Smoke test (use 3 browser profiles / private windows):
1. Register a **Hospital**, then a **Doctor** (both via /auth/register).
2. Doctor: Verification -> upload a degree, verify council registration (mock), PAN, Aadhaar OTP `123456`,
   selfie, emergency contact. Hospital: complete its KYB items.
3. Admin: Credentials -> approve anything waiting in the queue.
4. Hospital: Billing -> add money (mock credits instantly) -> Post shift -> Shifts -> **Fund from wallet**.
5. Doctor: Payments -> add a UPI id -> Open shifts -> Accept -> My shifts -> Check in (note the arrival code).
6. Hospital: Shifts -> Confirm checkout -> enter the code. Doctor: payout shows Paid same day with a UTR.
7. Admin: Finance (see the margin that doctor and hospital never see), Users, Audit.

## 7. Scheduled jobs
Open `supabase/schedule.sql`, replace `<PROJECT_REF>` and `<SERVICE_ROLE_KEY>` (Settings -> API -> service_role, keep it secret),
and run it in the SQL Editor.

## 8. Tests (optional, needs a scratch Postgres — NOT your live project)
```bash
psql -f supabase/migrations/0001_init.sql && psql -f supabase/migrations/0002_operations.sql
psql -f supabase/tests/0002_operations.test.sql     # last row: failures = 0
```
(The tests need Supabase's `auth`/`storage` schemas, so run them on a Supabase *branch* database, not a plain Postgres.)

## 9. Deploy the web app
```bash
npm run build:prod                 # output: dist/app/browser
```
Upload `dist/app/browser` to Netlify / Vercel / Cloudflare Pages / Firebase Hosting with an SPA fallback to `index.html`.
Then fix `og:url` and the canonical link in `src/index.html`, and add the domain to Supabase Auth URL settings.

## 10. Android / iOS
```bash
npm run cap:sync
npx cap add android && npx cap add ios      # first time only (use current Android Studio and Xcode; Capacitor 9 may need newer versions than your machine has)
npm run cap:assets                          # icons + splash
npx cap open android                        # or ios (macOS + Xcode only)
```
Add camera permission text before store submission: iOS `NSCameraUsageDescription`, Android `CAMERA`.

## 11. Going live (do not skip)
- Replace mocks: remove `ALLOW_MOCK_*`, set `PAYMENT_PROVIDER=razorpay` with the Razorpay / RazorpayX keys and webhook secrets
  (see README), and implement or configure a real KYC provider. Test in Razorpay **test mode** first; those adapters have never run live.
- Point Razorpay webhooks at `https://<ref>.supabase.co/functions/v1/payment-webhook` and `.../payout-webhook`.
- Have your CA confirm TDS (currently 0%), GST on margin (18%) and the invoice format; counsel on Aadhaar use. See README "Decisions".
- Enable Supabase backups, and rotate any key that was ever pasted into chat or committed.

---

## 12. RPACPC verification (real KYC)

RPACPC's API reference is shared only after you sign up, so the adapter is **configuration-driven**: you paste the paths and response fields from their docs into one secret instead of editing code.

1. Request a demo and a sandbox token: https://rpacpc.com/request-demo/ . Ask for the API reference for PAN, GSTIN, Doctor (NMC/State), Nurse, ANM/GNM, Drug Licence and Aadhaar.
2. Copy `supabase/functions/_shared/rpacpc.example.json`, replace every `REPLACE_ME` with the path, method and response field names from their docs.
3. Set the secrets (sandbox first):

```bash
npx supabase secrets set KYC_PROVIDER=rpacpc \
  RPACPC_BASE_URL=https://<their-base-url> \
  RPACPC_TOKEN=<token> \
  RPACPC_ENDPOINTS="$(cat supabase/functions/_shared/rpacpc.example.json | tr -d '\n')"
npx supabase functions deploy verify-credential
```

4. Do NOT set `ALLOW_MOCK_KYC` in production.
5. If RPACPC Aadhaar is DigiLocker-redirect only, the OTP screen will not fit it; the PAN, GSTIN, council and drug-licence checks work independently of Aadhaar.
6. A missing or wrong endpoint fails loudly with a configuration error. It never marks someone verified.

## 13. SMS login codes with Fast2SMS

Prerequisites (India, outside this repo): DLT registration, an approved sender ID (3-6 letters), an approved OTP template, and a first ₹100 recharge (Fast2SMS refuses API use before it).

Suggested template (must match the text you register on DLT exactly):
`Your MediDuty verification code is {#var#}. Do not share it with anyone.`

```bash
npx supabase functions deploy send-sms --no-verify-jwt
npx supabase secrets set FAST2SMS_API_KEY=<key> FAST2SMS_SENDER_ID=<sender> \
  FAST2SMS_TEMPLATE_ID=<dlt-template-id> SEND_SMS_HOOK_SECRET='v1,whsec_...'
```

Then in the Dashboard: Authentication, Hooks, Send SMS, choose HTTPS and enter
`https://<project-ref>.supabase.co/functions/v1/send-sms`. Generate the secret there and paste it into `SEND_SMS_HOOK_SECRET`. Also enable the Phone provider under Authentication, Providers.

## 14. Public website and legal pages

Home, What we offer, How it works, About, Privacy Policy and Terms are public routes (`/`, `/what-we-offer`, `/how-it-works`, `/about`, `/privacy`, `/terms`). Fill `platform.legalName`, `gstin`, `address` and the support contacts in both environment files. **The Privacy Policy and Terms are drafts.** Have a lawyer review them (bracketed items are yours to decide) before launch.

## 15. Demo video

`demo-video/` holds a captioned silent walkthrough (MP4), the narration script (`narration-script.md`) and subtitles (`narration.srt`). Add voice with an AI voice tool and re-time as needed.
