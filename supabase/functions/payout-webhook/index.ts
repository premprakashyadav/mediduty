// Payout provider webhook (RazorpayX shape). Moves a shift's payment to PAID_SAME_DAY once the transfer
// settles, or flags it for admin retry when the transfer fails.
//
// Deploy with JWT verification OFF (see supabase/config.toml) — the HMAC signature is the authentication.
// Secrets:  RAZORPAYX_WEBHOOK_SECRET
//
// NOTE: event and field names below follow RazorpayX's documented payout webhooks as I know them; confirm
// them against your provider's current docs (and swap this adapter for Cashfree if you use that) before go-live.
import { serviceClient } from '../_shared/auth.ts';

interface PayoutEntity {
  id: string;
  reference_id?: string; // we set this to the shift id when initiating the payout
  utr?: string | null;
  status?: string;
  failure_reason?: string | null;
  status_details?: { description?: string } | null;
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

  const secret = Deno.env.get('RAZORPAYX_WEBHOOK_SECRET');
  if (!secret) {
    console.error('RAZORPAYX_WEBHOOK_SECRET is not set');
    return new Response('Webhook not configured', { status: 500 });
  }

  const raw = await req.text(); // the signature covers the exact raw body
  const signature = req.headers.get('x-razorpay-signature') ?? '';
  if (!timingSafeEqual(await hmacHex(secret, raw), signature)) {
    return new Response('Invalid signature', { status: 401 });
  }

  let event: { event?: string; payload?: { payout?: { entity?: PayoutEntity } } };
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }

  const payout = event.payload?.payout?.entity;
  const shiftId = payout?.reference_id;
  if (!payout || !shiftId) return ok({ ignored: true }); // not a payout event we track

  const db = serviceClient();

  switch (event.event) {
    case 'payout.processed': {
      // Idempotent: settle_payout only transitions a payout that is still PROCESSING, so provider retries are harmless.
      const { error } = await db.rpc('settle_payout', { p_shift: shiftId, p_ref: payout.id, p_utr: payout.utr ?? null });
      if (error) {
        console.error('settle_payout failed', error.message);
        return new Response('DB error', { status: 500 }); // non-2xx makes the provider retry
      }
      return ok();
    }

    case 'payout.failed':
    case 'payout.rejected':
    case 'payout.reversed': {
      // The practitioner keeps seeing PROCESSING_PAYOUT; the admin ledger shows "failed - retry".
      const reason = payout.failure_reason ?? payout.status_details?.description ?? event.event;
      const { error } = await db.rpc('fail_payout', { p_shift: shiftId, p_ref: payout.id, p_reason: reason });
      if (error) {
        console.error('fail_payout failed', error.message);
        return new Response('DB error', { status: 500 });
      }
      return ok();
    }

    default:
      return ok({ ignored: event.event });
  }
});
