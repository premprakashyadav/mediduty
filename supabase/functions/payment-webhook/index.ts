// Razorpay Payments webhook: credits a hospital's wallet when a payment is captured.
// Deploy with JWT verification OFF (supabase/config.toml) — the HMAC signature is the authentication.
// Secret: RAZORPAY_WEBHOOK_SECRET.   Like the payout adapter, verify the event shape against Razorpay's current docs.
import { serviceClient } from '../_shared/auth.ts';

interface PaymentEntity {
  id: string;
  amount: number; // paise
  currency?: string;
  status?: string;
  notes?: { hospital_id?: string } | unknown[];
}

const enc = new TextEncoder();

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const ok = (body: unknown = { ok: true }) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const secret = Deno.env.get('RAZORPAY_WEBHOOK_SECRET');
  if (!secret) {
    console.error('RAZORPAY_WEBHOOK_SECRET is not set');
    return new Response('Webhook not configured', { status: 500 });
  }

  const raw = await req.text();
  if (!timingSafeEqual(await hmacHex(secret, raw), req.headers.get('x-razorpay-signature') ?? '')) {
    return new Response('Invalid signature', { status: 401 });
  }

  let event: { event?: string; payload?: { payment?: { entity?: PaymentEntity } } };
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }
  if (event.event !== 'payment.captured') return ok({ ignored: event.event });

  const p = event.payload?.payment?.entity;
  const notes = p?.notes && !Array.isArray(p.notes) ? (p.notes as { hospital_id?: string }) : undefined;
  const hospitalId = notes?.hospital_id;
  if (!p || !hospitalId || !Number.isFinite(p.amount) || p.amount <= 0 || (p.currency && p.currency !== 'INR')) {
    return ok({ ignored: 'not a MediDuty wallet top-up' });
  }

  // credit_wallet is idempotent on the payment id, so webhook retries cannot credit twice.
  const { error } = await serviceClient().rpc('credit_wallet', { p_hospital: hospitalId, p_amount: p.amount / 100, p_ref: p.id });
  if (error) {
    console.error('credit_wallet failed', error.message);
    return new Response('DB error', { status: 500 }); // non-2xx makes Razorpay retry
  }
  return ok();
});
