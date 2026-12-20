// Starts a hospital wallet top-up.
//   mock mode     -> credits the wallet immediately (development only).
//   razorpay mode -> creates an order; the browser opens Razorpay Checkout, and the payment-webhook function
//                    credits the wallet when Razorpay confirms the payment. The browser is never trusted to say "paid".
import { corsHeaders, json } from '../_shared/cors.ts';
import { HttpError, requireCaller, serviceClient } from '../_shared/auth.ts';
import { getGatewayProvider, PaymentConfigError, ProviderRejectedError } from '../_shared/payments.ts';

const MIN_TOPUP = 500;
const MAX_TOPUP = 500000;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const db = serviceClient();
    const caller = await requireCaller(req, db);
    if (caller.role !== 'HOSPITAL') throw new HttpError(403, 'Only hospitals have a wallet.');

    const body = (await req.json()) as { amount?: unknown };
    const amount = Number(body.amount);
    if (!Number.isInteger(amount) || amount < MIN_TOPUP || amount > MAX_TOPUP) {
      throw new HttpError(400, `Enter a whole-rupee amount between ₹${MIN_TOPUP} and ₹${MAX_TOPUP}.`);
    }

    const gateway = getGatewayProvider();
    const order = await gateway.createOrder({ hospitalId: caller.id, amountInr: amount, receipt: `wt_${crypto.randomUUID().slice(0, 30)}` });

    if (order.mode === 'mock') {
      const { error } = await db.rpc('credit_wallet', { p_hospital: caller.id, p_amount: amount, p_ref: order.orderId });
      if (error) throw error;
      return json({ mode: 'mock', credited: amount });
    }
    return json({ mode: 'razorpay', orderId: order.orderId, keyId: order.keyId, amountPaise: order.amountPaise });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if (e instanceof ProviderRejectedError) return json({ error: `The payment gateway refused the request: ${e.message}` }, 400);
    if (e instanceof PaymentConfigError) {
      console.error(e.message);
      return json({ error: 'Top-ups are temporarily unavailable.' }, 503);
    }
    console.error('wallet-topup failed', e instanceof Error ? e.message : e);
    return json({ error: 'Could not start the top-up.' }, 500);
  }
});
