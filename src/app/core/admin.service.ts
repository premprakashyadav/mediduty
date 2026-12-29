import { Injectable, inject } from '@angular/core';
import { callRpc } from './edge';
import {
  AccountStatus, AdminShift, AdminUserRow, AuditEntry, Credential, CredentialQueueItem, SuspensionDuration, UserRole,
  VerificationStatus,
} from './models';
import { SupabaseService } from './supabase.service';

export interface UserQuery {
  search?: string;
  role?: UserRole | null;
  accountStatus?: AccountStatus | null;
  verification?: VerificationStatus | null;
  limit?: number;
  offset?: number;
}

@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly sb = inject(SupabaseService).client;

  listUsers(q: UserQuery): Promise<AdminUserRow[]> {
    return callRpc<AdminUserRow[]>(this.sb, 'admin_list_users', {
      p_search: q.search?.trim() || null,
      p_role: q.role ?? null,
      p_account_status: q.accountStatus ?? null,
      p_verification: q.verification ?? null,
      p_limit: q.limit ?? 25,
      p_offset: q.offset ?? 0,
    });
  }
  suspend(target: string, reason: string, duration: SuspensionDuration) {
    return callRpc(this.sb, 'suspend_account', { p_target: target, p_reason: reason, p_duration: duration });
  }
  reinstate(target: string, note?: string) {
    return callRpc(this.sb, 'reinstate_account', { p_target: target, p_note: note?.trim() || null });
  }

  async userCredentials(userId: string): Promise<Credential[]> {
    const { data, error } = await this.sb.from('credentials').select('*').eq('user_id', userId).order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as Credential[];
  }
  /** Short-lived (5 min) signed link to a private document. Never cached or stored. */
  async signedUrl(path: string): Promise<string> {
    const { data, error } = await this.sb.storage.from('credentials').createSignedUrl(path, 300);
    if (error || !data) throw new Error(error?.message ?? 'Could not open the document.');
    return data.signedUrl;
  }

  async credentialQueue(): Promise<CredentialQueueItem[]> {
    const { data, error } = await this.sb.from('v_credential_queue').select('*').order('created_at');
    if (error) throw new Error(error.message);
    return (data ?? []) as CredentialQueueItem[];
  }
  reviewCredential(id: string, decision: 'VERIFIED' | 'REJECTED', note?: string) {
    return callRpc(this.sb, 'review_credential', { p_id: id, p_decision: decision, p_note: note?.trim() || null });
  }

  resolveDispute(shift: string, decision: 'RELEASE' | 'REFUND', note: string) {
    return callRpc(this.sb, 'admin_resolve_dispute', { p_shift: shift, p_resolution: decision, p_note: note });
  }
  retryPayout(shift: string) {
    return callRpc(this.sb, 'request_payout_retry', { p_shift: shift });
  }

  /** Shifts where the user is the hospital or the practitioner — filtered in the DB, not client-side. */
  async shiftsForUser(userId: string, limit = 50): Promise<AdminShift[]> {
    const { data, error } = await this.sb
      .from('v_admin_shifts')
      .select('*')
      .or(`hospital_id.eq.${userId},practitioner_id.eq.${userId}`)
      .order('starts_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as AdminShift[];
  }

  async auditLog(opts: { targetId?: string; limit?: number } = {}): Promise<AuditEntry[]> {
    let q = this.sb.from('v_audit_log').select('*').order('created_at', { ascending: false }).limit(opts.limit ?? 100);
    if (opts.targetId) q = q.eq('target_id', opts.targetId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data ?? []) as AuditEntry[];
  }
}
