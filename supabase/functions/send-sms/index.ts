// Supabase Auth "Send SMS" hook -> Fast2SMS (DLT route).
//
// Supabase Auth calls this function whenever it needs to text an OTP (phone login, phone linking, SMS password reset).
// The request is signed with the Standard Webhooks scheme; we reject anything that fails verification, so only your own
// Supabase project can make this function send an SMS.
//
// Setup (see SETUP.md "SMS OTP"):
//   supabase secrets set SEND_SMS_HOOK_SECRET='v1,whsec_...'   (shown when you create the hook in the dashboard)
//   supabase secrets set FAST2SMS_API_KEY=... FAST2SMS_SENDER_ID=MEDDTY FAST2SMS_TEMPLATE_ID=<DLT template id>
//   supabase functions deploy send-sms --no-verify-jwt
//   Dashboard -> Authentication -> Hooks -> Send SMS -> HTTPS -> https://<ref>.supabase.co/functions/v1/send-sms
//
// The DLT template must have exactly one variable ({#var#}) carrying the OTP, e.g.
//   "Your MediDuty verification code is {#var#}. Do not share it with anyone."
import { Webhook } from 'npm:standardwebhooks@1.0.0';

const ENDPOINT = 'https://www.fast2sms.com/dev/bulkV2';

/** Accepts +919876543210, 919876543210 or 9876543210 and returns the 10-digit Indian mobile, or null. */
export function indianMobile(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(ten) ? ten : null;
}

/** Calls Fast2SMS. Exported with an injectable fetch so it can be tested without sending anything. */
export async function sendOtp(
  cfg: { apiKey: string; senderId: string; templateId: string },
  phone: string,
  otp: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const number = indianMobile(phone);
  if (!number) throw new Error('Only Indian mobile numbers are supported.');
  if (!/^\d{4,8}$/.test(otp)) throw new Error('Unexpected OTP format.');
  const url = new URL(ENDPOINT);
  url.search = new URLSearchParams({
    route: 'dlt', sender_id: cfg.senderId, message: cfg.templateId, variables_values: otp, numbers: number,
  }).toString();
  const res = await fetchFn(url, { headers: { authorization: cfg.apiKey } });
  const body = (await res.json().catch(() => ({}))) as { return?: boolean; message?: unknown; status_code?: number };
  if (!res.ok || body.return === false) {
    // Fast2SMS error codes (e.g. 416 low wallet balance, 427 number on DND, 500 template not approved).
    // Log the code only — never the phone number or OTP.
    console.error('fast2sms failed', res.status, body.status_code ?? '', JSON.stringify(body.message ?? '').slice(0, 200));
    throw new Error('The SMS could not be sent.');
  }
}

function fail(status: number, message: string): Response {
  // Supabase Auth reads this shape and shows the message to the caller.
  return new Response(JSON.stringify({ error: { http_code: status, message } }), { status, headers: { 'Content-Type': 'application/json' } });
}

if (import.meta.main) {
  Deno.serve(async (req) => {
    if (req.method !== 'POST') return fail(405, 'Method not allowed');
    const secret = Deno.env.get('SEND_SMS_HOOK_SECRET');
    const apiKey = Deno.env.get('FAST2SMS_API_KEY');
    const senderId = Deno.env.get('FAST2SMS_SENDER_ID');
    const templateId = Deno.env.get('FAST2SMS_TEMPLATE_ID');
    if (!secret || !apiKey || !senderId || !templateId) return fail(500, 'SMS is not configured.');

    const raw = await req.text();
    let payload: { user?: { phone?: string }; sms?: { otp?: string } };
    try {
      payload = new Webhook(secret.replace(/^v1,whsec_/, '')).verify(raw, Object.fromEntries(req.headers)) as typeof payload;
    } catch {
      return fail(401, 'Invalid signature.');
    }
    const phone = payload.user?.phone, otp = payload.sms?.otp;
    if (!phone || !otp) return fail(400, 'Missing phone or OTP.');
    try {
      await sendOtp({ apiKey, senderId, templateId }, phone, otp);
    } catch (e) {
      return fail(500, e instanceof Error ? e.message : 'The SMS could not be sent.');
    }
    return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
  });
}
