// Sends practitioner payouts.
//   * Browser call:   { "shiftId": "<uuid>" }  — allowed for the shift's hospital, its practitioner, or an admin.
//   * Scheduler call: no body, Authorization = service-role key — sweeps every payout still waiting to be sent.
//     Run it every few minutes so a payout is never stranded (pg_cron + pg_net, or Supabase Scheduled Functions).
import { corsHeaders, json } from '../_shared/cors.ts';
import { HttpError, isServiceCall, requireCaller, serviceClient } from '../_shared/auth.ts';
import { getPayoutProvider, PaymentConfigError } from '../_shared/payments.ts';
import { processShiftPayout, type PayoutRun } from '../_shared/payout-runner.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const db = serviceClient();
    const provider = getPayoutProvider();
    const body = (await req.json().catch(() => ({}))) as { shiftId?: string };
    const results: PayoutRun[] = [];

    if (isServiceCall(req) && !body.shiftId) {
      const { data, error } = await db
        .from('payments')
        .select('shift_id')
        .eq('practitioner_payment_status', 'PROCESSING_PAYOUT')
        .eq('payout_failed', false)
        .is('payout_provider_ref', null)
        .order('payout_requested_at', { ascending: true })
        .limit(50);
      if (error) throw error;
      for (const row of data ?? []) results.push(await processShiftPayout(db, provider, row.shift_id as string));
      return json({ processed: results.length, results });
    }

    // A single shift, on behalf of a signed-in user.
    const shiftId = String(body.shiftId ?? '');
    if (!UUID_RE.test(shiftId)) throw new HttpError(400, 'A valid shiftId is required.');
    const caller = isServiceCall(req) ? null : await requireCaller(req, db);
    const { data: shift, error: sErr } = await db.from('shifts').select('hospital_id, practitioner_id').eq('id', shiftId).maybeSingle();
    if (sErr) throw sErr;
    if (!shift) throw new HttpError(404, 'Shift not found.');
    if (caller && caller.role !== 'ADMIN' && caller.id !== shift.hospital_id && caller.id !== shift.practitioner_id) {
      throw new HttpError(403, 'You cannot trigger this payout.');
    }
    results.push(await processShiftPayout(db, provider, shiftId));
    return json({ processed: 1, results });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if (e instanceof PaymentConfigError) {
      console.error(e.message);
      return json({ error: 'Payouts are temporarily unavailable.' }, 503);
    }
    console.error('process-payouts failed', e instanceof Error ? e.message : e);
    return json({ error: 'Payout processing failed.' }, 500);
  }
});
