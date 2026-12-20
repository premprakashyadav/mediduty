// Saves a practitioner's UPI ID or bank account. The full account number / UPI ID goes only to the payout provider,
// which returns an opaque fund-account id; we store that plus a masked label. Nothing sensitive is kept in our database.
import { corsHeaders, json } from '../_shared/cors.ts';
import { HttpError, requireCaller, serviceClient } from '../_shared/auth.ts';
import { getPayoutProvider, PaymentConfigError, ProviderRejectedError } from '../_shared/payments.ts';
import { processShiftPayout } from '../_shared/payout-runner.ts';

const UPI_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_RE = /^\d{9,18}$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const db = serviceClient();
    const caller = await requireCaller(req, db);
    if (!['DOCTOR', 'NURSE', 'PHARMACIST', 'WARD_BOY'].includes(caller.role)) {
      throw new HttpError(403, 'Only practitioners receive payouts.');
    }
    const provider = getPayoutProvider();
    const body = (await req.json()) as Record<string, unknown>;

    let result;
    if (body.method === 'UPI') {
      const upi = String(body.upi ?? '').trim();
      if (!UPI_RE.test(upi)) throw new HttpError(400, 'Enter a valid UPI ID, e.g. name@bank.');
      result = await provider.createFundAccount({ userId: caller.id, name: caller.full_name, method: 'UPI', upi });
    } else if (body.method === 'BANK') {
      const holderName = String(body.holderName ?? '').trim();
      const ifsc = String(body.ifsc ?? '').trim().toUpperCase();
      const accountNumber = String(body.accountNumber ?? '').replace(/\s/g, '');
      if (holderName.length < 3 || holderName.length > 100) throw new HttpError(400, 'Enter the account holder name.');
      if (!IFSC_RE.test(ifsc)) throw new HttpError(400, 'Enter a valid IFSC code.');
      if (!ACCOUNT_RE.test(accountNumber)) throw new HttpError(400, 'Enter a valid account number (9–18 digits).');
      result = await provider.createFundAccount({ userId: caller.id, name: caller.full_name, method: 'BANK', bank: { holderName, ifsc, accountNumber } });
    } else {
      throw new HttpError(400, 'Choose UPI or bank account.');
    }

    const { error } = await db.from('payout_accounts').upsert({
      user_id: caller.id,
      method: body.method as string,
      display_label: result.label,
      provider_fund_account_id: result.fundAccountId,
      verified: true,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;

    // Un-park payouts that were waiting for an account, then send them now.
    await db.rpc('release_waiting_payouts', { p_user: caller.id });
    const { data: waiting } = await db
      .from('payments')
      .select('shift_id, shifts!inner(practitioner_id)')
      .eq('practitioner_payment_status', 'PROCESSING_PAYOUT')
      .eq('payout_failed', false)
      .is('payout_provider_ref', null)
      .eq('shifts.practitioner_id', caller.id);
    for (const row of waiting ?? []) await processShiftPayout(db, provider, row.shift_id as string);

    return json({ label: result.label });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if (e instanceof ProviderRejectedError) return json({ error: `Your payout provider rejected these details: ${e.message}` }, 400);
    if (e instanceof PaymentConfigError) {
      console.error(e.message);
      return json({ error: 'Payout setup is temporarily unavailable.' }, 503);
    }
    console.error('save-payout-account failed', e instanceof Error ? e.message : e);
    return json({ error: 'Could not save your payout account.' }, 500);
  }
});
