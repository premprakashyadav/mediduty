import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { type PayoutProvider, type PayoutMethod, ProviderRejectedError } from './payments.ts';

export type PayoutOutcome = 'SKIPPED' | 'SETTLED' | 'PENDING' | 'FAILED' | 'UNKNOWN';
export interface PayoutRun {
  shiftId: string;
  outcome: PayoutOutcome;
  detail?: string;
}

interface Claim {
  shift_id: string;
  amount: number;
  method: PayoutMethod;
  fund_account_id: string;
  retry_count: number;
}

/**
 * Sends one shift's payout. Safe to call repeatedly and concurrently:
 *  - claim_payout() hands the payout to exactly one caller (others get nothing);
 *  - the provider idempotency key is constant for a given logical attempt, so a retry can never pay twice;
 *  - only a DEFINITIVE provider refusal marks the payout failed. A network error or 5xx leaves the claim in place
 *    (it expires after 10 minutes and the next run re-sends with the SAME key), because the money may have moved.
 */
export async function processShiftPayout(db: SupabaseClient, provider: PayoutProvider, shiftId: string): Promise<PayoutRun> {
  const { data, error } = await db.rpc('claim_payout', { p_shift: shiftId });
  if (error) throw error;
  if (!data) return { shiftId, outcome: 'SKIPPED' };
  const claim = data as Claim;

  try {
    const res = await provider.createPayout({
      shiftId,
      fundAccountId: claim.fund_account_id,
      amountInr: Number(claim.amount),
      method: claim.method,
      idempotencyKey: `${shiftId}-${claim.retry_count}`,
    });

    if (res.status === 'FAILED') {
      await db.rpc('fail_payout', { p_shift: shiftId, p_ref: res.providerRef, p_reason: res.failureReason ?? 'Payout failed' });
      return { shiftId, outcome: 'FAILED', detail: res.failureReason };
    }
    await db.rpc('record_payout_initiated', { p_shift: shiftId, p_ref: res.providerRef });
    if (res.status === 'PROCESSED') {
      await db.rpc('settle_payout', { p_shift: shiftId, p_ref: res.providerRef, p_utr: res.utr ?? null });
      return { shiftId, outcome: 'SETTLED' };
    }
    return { shiftId, outcome: 'PENDING' }; // the provider webhook will settle it
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof ProviderRejectedError) {
      await db.rpc('fail_payout', { p_shift: shiftId, p_ref: null, p_reason: message });
      return { shiftId, outcome: 'FAILED', detail: message };
    }
    console.error('payout outcome unknown for shift', shiftId, message);
    return { shiftId, outcome: 'UNKNOWN', detail: 'The provider did not confirm; it will be retried automatically.' };
  }
}
