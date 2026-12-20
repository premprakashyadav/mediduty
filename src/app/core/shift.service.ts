import { Injectable, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { AdminShift, HospitalShift, PractitionerShift, ShiftView } from './models';
import { SupabaseService } from './supabase.service';

/**
 * Each audience reads from its OWN database view:
 *   practitioners → v_practitioner_shifts  (net payout only — no billed amount, no margin)
 *   hospitals     → v_hospital_shifts      (all-inclusive billed amount only — no payout, no margin)
 *   admins        → v_admin_shifts         (full breakdown)
 * The base `shifts` table is admin-only, so hiding commission does not rely on the UI.
 */
@Injectable({ providedIn: 'root' })
export class ShiftService {
  private readonly sb = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  async listForCurrentUser(limit = 200): Promise<ShiftView[]> {
    const role = this.auth.role();
    if (!role) return [];

    if (role === 'ADMIN') {
      const rows = await this.query<AdminShift>('v_admin_shifts', limit);
      return rows.map((r) => ({ kind: 'admin' as const, ...r }));
    }
    if (role === 'HOSPITAL') {
      const rows = await this.query<HospitalShift>('v_hospital_shifts', limit);
      return rows.map((r) => ({ kind: 'hospital' as const, ...r }));
    }
    const rows = await this.query<PractitionerShift>('v_practitioner_shifts', limit);
    return rows.map((r) => ({ kind: 'practitioner' as const, ...r }));
  }

  private async query<T>(view: string, limit: number): Promise<T[]> {
    const { data, error } = await this.sb.from(view).select('*').order('starts_at', { ascending: false }).limit(limit);
    if (error) throw error;
    return (data ?? []) as T[];
  }

  async pendingCredentialCount(): Promise<number> {
    const { count, error } = await this.sb
      .from('credentials')
      .select('id', { count: 'exact', head: true })
      .in('status', ['SUBMITTED', 'NEEDS_MANUAL_REVIEW']);
    if (error) throw error;
    return count ?? 0;
  }
}
