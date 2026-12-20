// Credentialing Edge Function. Only this function (service role) can create or verify COUNCIL_REGISTRATION,
// AADHAAR, PAN and GSTIN credentials — RLS prevents clients from inserting those rows themselves.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';
import { getProviders, ProviderConfigError, type CouncilRole } from '../_shared/providers.ts';

type Status = 'SUBMITTED' | 'VERIFIED' | 'NEEDS_MANUAL_REVIEW' | 'REJECTED';

interface Caller {
  id: string;
  role: string;
  full_name: string;
}

const PRACTITIONERS = ['DOCTOR', 'NURSE', 'PHARMACIST', 'WARD_BOY'];
const COUNCIL_ROLES: CouncilRole[] = ['DOCTOR', 'NURSE', 'PHARMACIST'];
const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) throw new HttpError(401, 'Please sign in again.');

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const caller = await loadCaller(admin, userData.user.id);

    const body = (await req.json()) as Record<string, unknown>;
    const providers = getProviders();

    switch (body.action) {
      case 'council_check': {
        if (!COUNCIL_ROLES.includes(caller.role as CouncilRole)) throw new HttpError(403, 'Council registration does not apply to your account type.');
        const council = str(body.council, 3, 120, 'council');
        const registrationNumber = str(body.registrationNumber, 3, 40, 'registration number').toUpperCase();
        const registrationYear = Number(body.registrationYear);
        if (!Number.isInteger(registrationYear) || registrationYear < 1950 || registrationYear > new Date().getFullYear()) {
          throw new HttpError(400, 'Enter a valid registration year.');
        }
        const r = await providers.councilCheck({
          role: caller.role as CouncilRole,
          council,
          registrationNumber,
          registrationYear,
          fullName: caller.full_name,
        });
        const status: Status =
          r.outcome === 'VERIFIED' ? 'VERIFIED'
          : r.outcome === 'NEEDS_MANUAL_REVIEW' ? 'NEEDS_MANUAL_REVIEW' // e.g. PG degree not yet synced to the register
          : 'REJECTED';
        const note =
          r.outcome === 'NOT_FOUND' ? 'No matching registration found.'
          : r.outcome === 'NAME_MISMATCH' ? 'The registered name does not match your profile name.'
          : r.outcome === 'INACTIVE' ? 'This registration is inactive or suspended.'
          : null;
        const id = await insertCredential(admin, {
          user_id: caller.id, kind: 'COUNCIL_REGISTRATION', status, identifier: registrationNumber,
          issuing_body: council, registration_year: registrationYear,
          provider: providers.name, provider_ref: r.providerRef, review_note: note,
          metadata: { outcome: r.outcome },
        });
        return json({ credentialId: id, status, message: note ?? undefined });
      }

      case 'digilocker_pull': {
        // Pharmacy certificates are pulled from DigiLocker but ALWAYS go to admin approval, never auto-verified.
        if (caller.role !== 'PHARMACIST') throw new HttpError(403, 'DigiLocker pull is for pharmacist accounts.');
        const { data: uploaded } = await admin
          .from('credentials')
          .select('file_path')
          .eq('user_id', caller.id)
          .eq('kind', 'DEGREE')
          .not('file_path', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (!uploaded?.file_path) throw new HttpError(400, 'Upload your certificate first, then request the DigiLocker check.');
        const r = await providers.digilockerPull({ fullName: caller.full_name, documentType: 'PHARMACY_CERTIFICATE' });
        if (!r.found) throw new HttpError(404, 'No matching certificate was found in your DigiLocker.');
        const id = await insertCredential(admin, {
          user_id: caller.id, kind: 'DEGREE', status: 'NEEDS_MANUAL_REVIEW', file_path: uploaded.file_path,
          provider: providers.name, provider_ref: r.providerRef, metadata: { digilocker: true },
        });
        return json({ credentialId: id, status: 'NEEDS_MANUAL_REVIEW', message: 'Certificate found in DigiLocker. It is now with our team for approval.' });
      }

      case 'aadhaar_start': {
        requirePractitioner(caller);
        const aadhaar = String(body.aadhaar ?? '');
        if (!/^[2-9]\d{11}$/.test(aadhaar)) throw new HttpError(400, 'Enter a valid 12-digit Aadhaar number.');
        return json(await providers.aadhaarStart(aadhaar)); // the Aadhaar number is never logged or stored
      }

      case 'aadhaar_verify': {
        requirePractitioner(caller);
        const requestId = str(body.requestId, 8, 200, 'request id');
        const otp = String(body.otp ?? '');
        if (!/^\d{6}$/.test(otp)) throw new HttpError(400, 'Enter the 6-digit OTP.');
        const r = await providers.aadhaarVerify(requestId, otp);
        const status: Status = r.verified ? 'VERIFIED' : 'REJECTED';
        const id = await insertCredential(admin, {
          user_id: caller.id, kind: 'AADHAAR', status, identifier: `XXXX-XXXX-${r.last4}`,
          provider: providers.name, provider_ref: r.providerRef,
          review_note: r.verified ? null : 'The OTP was incorrect or expired.',
        });
        return json({ credentialId: id, status, message: r.verified ? undefined : 'The OTP was incorrect or expired.' });
      }

      case 'pan_verify': {
        const pan = String(body.pan ?? '').toUpperCase();
        if (!PAN_RE.test(pan)) throw new HttpError(400, 'Enter a valid PAN, e.g. ABCDE1234F.');
        const r = await providers.panVerify(pan, caller.full_name);
        const ok = r.verified && r.nameMatch;
        const note = !r.verified ? 'This PAN could not be verified.' : !r.nameMatch ? 'The PAN name does not match your profile name.' : null;
        const id = await insertCredential(admin, {
          user_id: caller.id, kind: 'PAN', status: ok ? 'VERIFIED' : 'REJECTED',
          identifier: `${pan.slice(0, 2)}XXXXXX${pan.slice(-2)}`, // masked; the full PAN is not stored
          provider: providers.name, provider_ref: r.providerRef, review_note: note,
        });
        return json({ credentialId: id, status: ok ? 'VERIFIED' : 'REJECTED', message: note ?? undefined });
      }

      case 'gstin_verify': {
        if (caller.role !== 'HOSPITAL') throw new HttpError(403, 'GSTIN verification is for hospital accounts.');
        const gstin = String(body.gstin ?? '').toUpperCase();
        if (!GSTIN_RE.test(gstin)) throw new HttpError(400, 'Enter a valid 15-character GSTIN.');
        const r = await providers.gstinVerify(gstin);
        const note = !r.active ? 'This GSTIN is not active.' : null;
        const id = await insertCredential(admin, {
          user_id: caller.id, kind: 'GSTIN', status: r.active ? 'VERIFIED' : 'REJECTED', identifier: gstin,
          provider: providers.name, provider_ref: r.providerRef, review_note: note,
          metadata: { legal_name: r.legalName ?? null },
        });
        return json({ credentialId: id, status: r.active ? 'VERIFIED' : 'REJECTED', message: note ?? undefined });
      }

      default:
        throw new HttpError(400, 'Unknown action.');
    }
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if (e instanceof ProviderConfigError) {
      console.error(e.message);
      return json({ error: 'Verification is temporarily unavailable. Please try again later.' }, 503);
    }
    console.error('verify-credential failed', e instanceof Error ? e.message : e);
    return json({ error: 'Verification failed. Please try again.' }, 500);
  }
});

// ---------------------------------------------------------------- helpers
async function loadCaller(admin: SupabaseClient, id: string): Promise<Caller> {
  const { data, error } = await admin
    .from('profiles')
    .select('id, role, full_name, account_status, suspended_until')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(403, 'No account profile found.');
  const suspended =
    data.account_status === 'SUSPENDED' && (data.suspended_until === null || new Date(data.suspended_until) > new Date());
  if (suspended) throw new HttpError(403, 'Your account is suspended.');
  if (data.role === 'ADMIN') throw new HttpError(403, 'Admins do not submit credentials.');
  return data as Caller;
}

function requirePractitioner(c: Caller): void {
  if (!PRACTITIONERS.includes(c.role)) throw new HttpError(403, 'This check is for practitioner accounts.');
}

function str(v: unknown, min: number, max: number, label: string): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length < min || s.length > max) throw new HttpError(400, `Enter a valid ${label}.`);
  return s;
}

async function insertCredential(admin: SupabaseClient, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await admin.from('credentials').insert(row).select('id').single();
  if (error) throw error;
  return data.id as string;
}
