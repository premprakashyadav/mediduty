import { Injectable, inject } from '@angular/core';
import { callEdge, callRpc } from './edge';
import { OpenShift, PractitionerRole, PayoutAccount, ReliabilityBreakdown, WalletTx } from './models';
import { SupabaseService } from './supabase.service';

export interface PostShiftInput {
  role: PractitionerRole;
  startsAt: Date;
  endsAt: Date;
  /** The single all-inclusive rate the hospital pays. The platform's share is never entered or shown. */
  billedAmount: number;
  specialty?: string;
  notes?: string;
}

export type CheckoutResult = 'OK' | 'WRONG_CODE' | 'LOCKED';

/** Thin wrappers over the database's shift state-machine functions. All rules are enforced server-side. */
@Injectable({ providedIn: 'root' })
export class OperationsService {
  private readonly sb = inject(SupabaseService).client;

  // ---- hospital
  postShift(i: PostShiftInput): Promise<string> {
    return callRpc<string>(this.sb, 'post_shift', {
      p_role: i.role,
      p_starts: i.startsAt.toISOString(),
      p_ends: i.endsAt.toISOString(),
      p_billed: i.billedAmount,
      p_specialty: i.specialty?.trim() || null,
      p_notes: i.notes?.trim() || null,
    });
  }
  fundShift(shift: string) {
    return callRpc(this.sb, 'fund_shift', { p_shift: shift });
  }
  cancelShift(shift: string, reason: string) {
    return callRpc(this.sb, 'cancel_shift', { p_shift: shift, p_reason: reason });
  }
  confirmCheckout(shift: string, code: string) {
    return callRpc<CheckoutResult>(this.sb, 'confirm_checkout', { p_shift: shift, p_code: code });
  }
  markNoShow(shift: string) {
    return callRpc(this.sb, 'mark_no_show', { p_shift: shift });
  }

  // ---- practitioner
  async openShifts(): Promise<OpenShift[]> {
    const { data, error } = await this.sb.from('v_open_shifts').select('*').order('starts_at');
    if (error) throw new Error(error.message);
    return (data ?? []) as OpenShift[];
  }
  acceptShift(shift: string) {
    return callRpc(this.sb, 'accept_shift', { p_shift: shift });
  }
  withdraw(shift: string) {
    return callRpc(this.sb, 'withdraw_from_shift', { p_shift: shift });
  }
  checkIn(shift: string) {
    return callRpc(this.sb, 'check_in', { p_shift: shift });
  }

  // ---- both
  rate(shift: string, stars: number, comment?: string) {
    return callRpc(this.sb, 'rate_shift', { p_shift: shift, p_stars: stars, p_comment: comment?.trim() || null });
  }
  dispute(shift: string, reason: string) {
    return callRpc(this.sb, 'flag_dispute', { p_shift: shift, p_reason: reason });
  }
  async reliability(user?: string): Promise<ReliabilityBreakdown | null> {
    const rows = await callRpc<ReliabilityBreakdown[]>(this.sb, 'reliability_breakdown', { p_user: user ?? null });
    return rows?.[0] ?? null;
  }
}

@Injectable({ providedIn: 'root' })
export class WalletService {
  private readonly sb = inject(SupabaseService).client;

  async balance(): Promise<number> {
    const { data, error } = await this.sb.from('hospital_wallets').select('balance').maybeSingle();
    if (error) throw new Error(error.message);
    return Number(data?.balance ?? 0);
  }
  async transactions(limit = 200): Promise<WalletTx[]> {
    const { data, error } = await this.sb.from('wallet_transactions').select('id,shift_id,kind,amount,balance_after,created_at')
      .order('created_at', { ascending: false }).limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as WalletTx[];
  }
  topUp(amount: number) {
    return callEdge<{ mode: 'mock'; credited: number } | { mode: 'razorpay'; orderId: string; keyId: string; amountPaise: number }>(
      this.sb, 'wallet-topup', { amount });
  }

  async payoutAccount(): Promise<PayoutAccount | null> {
    const { data, error } = await this.sb.from('payout_accounts').select('method,display_label,verified,updated_at').maybeSingle();
    if (error) throw new Error(error.message);
    return (data as PayoutAccount | null) ?? null;
  }
  savePayoutAccount(input: { method: 'UPI'; upi: string } | { method: 'BANK'; holderName: string; ifsc: string; accountNumber: string }) {
    return callEdge<{ label: string }>(this.sb, 'save-payout-account', input);
  }
  /** Asks the server to (re)process this shift's payout; a no-op if it is not yet payable. */
  processPayout(shiftId: string) {
    return callEdge<{ processed: number }>(this.sb, 'process-payouts', { shiftId });
  }
}
