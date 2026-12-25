# MediDuty

Healthcare staffing and locum marketplace (Doctors, Nurses, Pharmacists, Ward Boys / GDAs) for Web (PWA), Android and iOS.
Ionic 9 + Angular 22 (standalone, signals, strict TypeScript 6) + Capacitor 9 on Supabase. Requires Node.js 24 or newer (Capacitor 9 CLI).

Both passes are in: the foundation (auth, RBAC, credentialing, hidden-margin pricing) and operations (shift lifecycle, escrow wallet, payouts, admin tooling). See [What is built](#what-is-built), [What was verified](#what-was-verified) and [Before launch](#before-launch).

## Quick start

```bash
npm install

# 1. Supabase project: apply the schema
supabase link --project-ref <ref>
supabase db push                          # runs migrations 0001_init.sql and 0002_operations.sql

# 2. Edge Functions + secrets
supabase secrets set KYC_PROVIDER=mock ALLOW_MOCK_KYC=true          # DEVELOPMENT ONLY
supabase secrets set PAYMENT_PROVIDER=mock ALLOW_MOCK_PAYMENTS=true  # DEVELOPMENT ONLY (instant fake top-ups / payouts)
# Production (Razorpay + RazorpayX), instead of the mock lines:
#   PAYMENT_PROVIDER=razorpay RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET
#   RAZORPAYX_KEY_ID RAZORPAYX_KEY_SECRET RAZORPAYX_ACCOUNT_NUMBER RAZORPAYX_WEBHOOK_SECRET
#   SUREPASS_TOKEN (or your own KycProvider)
supabase functions deploy verify-credential save-payout-account wallet-topup process-payouts
supabase functions deploy payout-webhook payment-webhook --no-verify-jwt   # config.toml already sets this
# then run supabase/schedule.sql in the SQL editor (payout sweep + suspension expiry)

# 3. Point the app at your project
#    edit src/environments/environment.ts and environment.prod.ts (URL, anon key, support contacts)

npm start                                 # http://localhost:4200
npm run build:prod                        # -> dist/app/browser (PWA + service worker)
```

### Provision the first admin
Admins can never be created through sign-up (the signup trigger refuses `role = ADMIN`). Create the user in the Supabase
dashboard (Auth → Users), then:

```sql
insert into public.profiles (id, role, full_name, email)
values ('<auth user uuid>', 'ADMIN', 'Platform Admin', '<email>');
```

### Native apps
```bash
python3 scripts/generate-icons.py         # regenerate brand assets (or drop real artwork into resources/)
npm run cap:sync                          # build + copy web assets
npx cap add android && npx cap add ios    # first time only
npm run cap:assets                        # app icons + splash from resources/
npx cap open android | ios
```
Add camera permission strings before store submission (iOS `NSCameraUsageDescription`, Android `CAMERA`), used for the live selfie.

## Added: RPACPC, Fast2SMS, public site

- `functions/_shared/rpacpc.ts`: RPACPC KYC adapter (Aadhaar, PAN, GSTIN, Doctor, Nurse, ANM/GNM, Drug Licence). Config-driven because their API reference is not public; PAN request/response shape is from their published page, other endpoints come from `RPACPC_ENDPOINTS`. See SETUP.md section 12.
- `functions/send-sms`: Supabase Send SMS hook delivering OTPs through Fast2SMS DLT route. See SETUP.md section 13.
- Public pages under `src/app/features/public/` (home, about, offer, how it works, privacy, terms). Legal text is a draft for counsel.

## What is built

| Area | Where |
|---|---|
| Branding, SEO, Open Graph, PWA manifest + service worker, Capacitor config (`com.mediduty.app`, `dist/app/browser`) | `src/index.html`, `src/manifest.webmanifest`, `ngsw-config.json`, `capacitor.config.ts` |
| Light/dark theme with your exact palettes, header toggle, persisted via `@capacitor/preferences`, follows OS until the user chooses | `src/global.scss`, `core/theme.service.ts` |
| Responsive shell: bottom tab bar on mobile, sidebar for Hospital/Admin on desktop | `layout/shell.component.ts` |
| Auth: email+password, mobile OTP, register (5 self-serve roles), forgot password by email link **or** SMS OTP, strong-password rules, global session revocation after reset | `features/auth/*`, `core/auth.service.ts` |
| Guards: `authGuard`, `accountStatusGuard`, `roleGuard`, `verifiedGuard` (+ suspended-only and recovery guards) | `core/guards.ts`, `app.routes.ts` |
| Account Suspended screen (reason, date, duration or "Permanent", appeal email, call support) | `features/auth/suspended.page.ts` |
| 6 role homes (Doctor, Nurse, Pharmacist, Ward Boy share one component; Hospital; Admin) | `features/home/*` |
| Verification checklist per role + `VerificationService` + `verify-credential` Edge Function with a swappable KYC provider adapter | `features/verification`, `core/verification`, `supabase/functions` |
| Silent-margin pricing, per-audience money views, payment status badges for all roles, admin ledger card | `0001_init.sql`, `shared/shift-card.component.ts` |
| Admin suspend / reinstate / credential-review functions with audit log | `0001_init.sql` |
| Payout webhook (HMAC-verified, idempotent) → `PAID_SAME_DAY` / failed-payout flag | `supabase/functions/payout-webhook` |
| Shift lifecycle in the database: post → fund (escrow) → accept → check-in → checkout with 6-digit arrival code (5 attempts then locked) → payout; no-show, withdraw, cancel with 24h window, disputes, ratings, reliability score | `0002_operations.sql`, `core/operations.service.ts` |
| Hospital wallet (top-up via gateway, escrow lock/refund ledger), practitioner payout account (UPI / bank; only an opaque id + masked label stored) | `wallet-topup`, `payment-webhook`, `save-payout-account`, `core/operations.service.ts` |
| Payout pipeline: claim → provider transfer with idempotency key → webhook settles; admin retry; scheduled sweep | `process-payouts`, `_shared/payout-runner.ts`, `schedule.sql` |
| Practitioner screens: Open shifts, My shifts (check-in, arrival code, withdraw, rate, report problem), Payments (payout account, history, receipts) | `features/practitioner/*` |
| Hospital screens: Post shift (one all-inclusive rate), Shifts (fund, checkout by code, no-show, cancel, rate, dispute), Billing (top-up, ledger, monthly statement, receipts) | `features/hospital/*` |
| Admin screens: User management (search, filters, documents via signed URL, reliability, shift history, suspend 7d/30d/permanent with mandatory reason, reinstate, per-user audit), Credential review, Finance & disputes (failed-payout retry, release/refund), Audit trail | `features/admin/*` |
| Profile & history for all 6 roles (editable profile, mobile linking for OTP login, credential vault, reliability breakdown, filterable shift history, receipts) | `features/profile/profile.page.ts` |
| Notifications: DB-generated, realtime bell in the header | `core/notifications.service.ts`, `layout/shell.component.ts` |
| Pharmacist DigiLocker cross-check (always goes to admin approval) | `verify-credential` (`digilocker_pull`) |
| iOS home-screen launch images (light + dark, 8 device sizes) | `scripts/generate-icons.py`, `src/index.html` |

## How commission stays hidden

Hiding a column in the UI is not protection, so it is enforced in the database:

- `shifts` and `payments` hold both the payout and the billed amount, and are readable **only by admins** (RLS).
- Practitioners read `v_practitioner_shifts`, hospitals read `v_hospital_shifts`. Those views simply do not contain the other side's money columns or any margin/GST/TDS figures. Admins read `v_admin_shifts`.
- The Angular models are separate types per audience, and `ShiftCard` switches on them, so a template cannot render a field the audience's type does not have.
- Billed amount, GST, TDS and platform revenue are derived by a trigger from the payout and `pricing_config`; nothing client-side can set them.

Other guarantees (all covered by tests): users cannot change their own role, status, verification state or reliability score; clients cannot create Aadhaar/PAN/GSTIN/council credentials (only the Edge Function can); documents live in a private bucket under `{userId}/…` and open only through 2-minute signed URLs; suspended accounts see no shifts and cannot upload.

## Tests

Both suites are plain SQL with a `ck()/throws()/succeeds()/as_user()` harness and print a final `failures | total` row (expected `0`).

- `supabase/tests/0001_init.test.sql` — 98 checks: pricing math, column hiding, RLS, anon lockout, verification roll-up, storage, suspension.
- `supabase/tests/0002_operations.test.sql` — 182 checks: shift state machine, escrow, wallet idempotency, arrival-code lockout, payouts and retries, disputes, ratings/reliability, notifications, admin user listing, and a **money-conservation invariant** (wallets + live escrow + released funds = total top-ups).

Run each on a **fresh scratch** database after applying both migrations (the suites leave data behind, so do not run one after the other on the same database):

```bash
psql -f supabase/migrations/0001_init.sql && psql -f supabase/migrations/0002_operations.sql
psql -f supabase/tests/0002_operations.test.sql        # or 0001_init.test.sql on its own fresh DB
```
They were run on local Postgres with minimal Supabase stubs (`auth`, `storage`, roles); run them once on a Supabase branch too.

## What was verified

| Check | Result |
|---|---|
| SQL suites on fresh databases | 98/98 and 182/182 |
| Angular production build (strict TS + strict templates) | passes |
| Deno type-check of all 6 Edge Functions | passes |
| **Not done:** run the app against a live Supabase project; execute any Edge Function; exercise the Razorpay/RazorpayX/Surepass adapters; test on a device | needs your accounts |

The UI has never been clicked through against a real backend, so expect to find some rough edges in the first end-to-end run.

## Decisions that need your sign-off before launch

1. **TDS 194J.** Migration 0002 sets every TDS rate to **0%**, so nothing is withheld until your CA confirms applicability, rate and whether the shown payout is pre- or post-TDS. Then update `pricing_config`; practitioner screens already show a "tax deducted" line whenever it is non-zero.
2. **GST on the margin** is modelled as 18%, with the margin treated as GST-inclusive. Confirm with your CA.
3. **Aadhaar.** The flow verifies by OTP and stores only the last 4 digits. Private-company Aadhaar authentication is legally restricted in India; confirm your provider and legal basis with counsel before enabling it.
4. **"Silent" commission.** Hiding the margin from both sides is a business choice; check it against your customer contracts and any consumer/marketplace disclosure obligations.
5. **Live selfie** is a photo capture reviewed by an admin. There is no liveness or face-match provider yet.
6. **Mock KYC provider** (`KYC_PROVIDER=mock`) accepts OTP `123456` and "verifies" any registration number. It refuses to run unless `ALLOW_MOCK_KYC=true`. Never set that in production; implement a real `KycProvider` in `supabase/functions/_shared/providers.ts`.
7. **Placeholders:** `supportEmail` / `supportPhone` in `src/environments/*`, the privacy-notice wording on the register checkbox, and `og:url` / canonical link in `index.html` (production domain).
8. **Receipts are not tax invoices.** The downloadable receipts/statements (`core/documents.ts`) are payment records. A statutory GST invoice (series, SAC code, place of supply, e-invoicing thresholds) needs your CA. Set `environment.platform` (legal name, GSTIN, address) first.
9. **Razorpay adapters are untested.** `_shared/payments.ts` implements Razorpay orders and RazorpayX payouts from the public docs but was never run against a test account. Run a test-mode top-up and payout end to end before enabling.
10. The payout webhook follows RazorpayX's payout webhook shape as I understand it; verify event and field names against the current docs (or write a Cashfree adapter).

## Before launch

Known gaps rather than missing features:

- Live selfie has no liveness / face-match provider; an admin reviews the photo.
- Receipts open as a print page ("Save as PDF"); there is no server-side PDF or emailed invoice.
- Push notifications (FCM/APNs) are not wired; notifications are in-app and realtime only.
- Reception QR checkout is not built; checkout uses the 6-digit arrival code.
- Shift matching broadcasts to all matching verified practitioners; there is no ranking by distance or score yet.
- Fill in `og:url` / canonical in `index.html`, privacy-notice wording, support contacts, and add camera permission strings for the native apps.

The Deno Edge Functions type-check but were **never executed**; deploy to a Supabase branch and exercise them before relying on them.
