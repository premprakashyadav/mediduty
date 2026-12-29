import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { IonButton, IonSpinner } from '@ionic/angular';
import { AdminService } from '../../core/admin.service';
import { AdminShift } from '../../core/models';
import { NotificationService } from '../../core/notifications.service';
import { WalletService } from '../../core/operations.service';
import { ShiftService } from '../../core/shift.service';
import { errorMessage } from '../../core/validators';
import { ShiftCardComponent } from '../../shared/shift-card.component';
import { UiService } from '../../shared/ui.service';

@Component({
  selector: 'app-admin-finance',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, IonButton, IonSpinner, ShiftCardComponent],
  template: `
    <div class="md-page">
      <h1 class="md-h1">Finance & disputes</h1>
      <p class="md-sub">Escrow ledger, failed payouts and disputes. Margin figures are visible to admins only.</p>

      @if (loading()) { <ion-spinner name="dots"></ion-spinner> }
      @else {
        <div class="md-grid">
          <div class="md-card md-stat"><div class="label">Billed (all shifts)</div><div class="value">{{ billed() | currency: 'INR' : 'symbol' : '1.0-0' }}</div></div>
          <div class="md-card md-stat"><div class="label">Net platform revenue</div><div class="value">{{ revenue() | currency: 'INR' : 'symbol' : '1.0-0' }}</div><div class="hint">Completed shifts</div></div>
          <div class="md-card md-stat"><div class="label">Failed payouts</div><div class="value">{{ failed().length }}</div></div>
          <div class="md-card md-stat"><div class="label">Open disputes</div><div class="value">{{ disputes().length }}</div></div>
        </div>
        @if (error()) { <p class="md-error" role="alert">{{ error() }}</p> }

        <h2 class="md-section-title">Failed payouts</h2>
        @for (s of failed(); track s.id) {
          <div class="md-card row">
            <div><strong>{{ s.hospital_name }} → {{ s.practitioner_name || '—' }}</strong>
              <div class="muted">{{ s.starts_at | date: 'd MMM y' }} · {{ s.practitioner_net_payout | currency: 'INR' : 'symbol' : '1.0-0' }} · attempts {{ s.retry_count ?? 0 }}</div>
              <div class="md-error">{{ s.failure_reason || 'Unknown failure' }}</div></div>
            <ion-button size="small" [disabled]="busy() === s.id" (click)="retry(s)">Retry payout</ion-button>
          </div>
        } @empty { <div class="md-card">No failed payouts.</div> }

        <h2 class="md-section-title">Disputes</h2>
        @for (s of disputes(); track s.id) {
          <div class="md-card row">
            <div><strong>{{ s.hospital_name }} → {{ s.practitioner_name || '—' }}</strong>
              <div class="muted">{{ s.starts_at | date: 'd MMM y' }} · {{ s.hospital_billed_amount | currency: 'INR' : 'symbol' : '1.0-0' }} in escrow</div>
              <div>“{{ s.dispute_reason }}”</div></div>
            <div class="btns">
              <ion-button size="small" [disabled]="busy() === s.id" (click)="resolve(s, 'RELEASE')">Release to practitioner</ion-button>
              <ion-button size="small" fill="outline" color="danger" [disabled]="busy() === s.id" (click)="resolve(s, 'REFUND')">Refund hospital</ion-button>
            </div>
          </div>
        } @empty { <div class="md-card">No open disputes.</div> }

        <h2 class="md-section-title">Ledger</h2>
        <div class="md-grid" style="grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr))">
          @for (s of recent(); track s.id) { <app-shift-card [shift]="wrap(s)" /> }
        </div>
      }
    </div>
  `,
  styles: [`.row{display:flex;justify-content:space-between;gap:12px;margin-bottom:8px;align-items:center;flex-wrap:wrap}.muted{color:var(--md-muted);font-size:.8rem}.btns{display:flex;gap:8px;flex-wrap:wrap}`],
})
export class AdminFinancePage implements OnInit, OnDestroy {
  private readonly shiftsApi = inject(ShiftService);
  private readonly api = inject(AdminService);
  private readonly wallet = inject(WalletService);
  private readonly ui = inject(UiService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  protected readonly all = signal<AdminShift[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly busy = signal('');

  protected readonly failed = computed(() => this.all().filter((s) => s.payout_failed));
  protected readonly disputes = computed(() => this.all().filter((s) => s.practitioner_payment_status === 'ON_HOLD_DISPUTE'));
  protected readonly billed = computed(() => this.all().filter((s) => s.status !== 'CANCELLED').reduce((t, s) => t + s.hospital_billed_amount, 0));
  protected readonly revenue = computed(() => this.all().filter((s) => s.status === 'COMPLETED').reduce((t, s) => t + s.net_platform_revenue, 0));
  protected readonly recent = computed(() => this.all().slice(0, 60));

  protected wrap(s: AdminShift) {
    return { kind: 'admin' as const, ...s };
  }

  ngOnInit(): void {
    void this.load();
    // Admins receive no notifications — refresh when the app resumes.
    this.offLive = this.notes.onLiveData([], () => void this.load(true));
  }

  ngOnDestroy(): void {
    this.offLive?.();
  }

  protected async retry(s: AdminShift): Promise<void> {
    this.busy.set(s.id);
    try {
      await this.api.retryPayout(s.id);
      await this.wallet.processPayout(s.id);
      await this.ui.toast('Retry started.', 'success');
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    } finally {
      this.busy.set('');
      await this.load();
    }
  }

  protected async resolve(s: AdminShift, d: 'RELEASE' | 'REFUND'): Promise<void> {
    const v = await this.ui.prompt(d === 'RELEASE' ? 'Release payment to practitioner' : 'Refund the hospital',
      [{ name: 'note', label: 'Resolution note (recorded in audit trail)', type: 'textarea', required: true }], 'Resolve');
    if (!v) return;
    this.busy.set(s.id);
    try {
      await this.api.resolveDispute(s.id, d, v['note']);
      if (d === 'RELEASE') await this.wallet.processPayout(s.id).catch(() => undefined);
      await this.ui.toast('Dispute resolved.', 'success');
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    } finally {
      this.busy.set('');
      await this.load();
    }
  }

  private async load(silent = false): Promise<void> {
    if (!silent) this.loading.set(true);
    try {
      const rows = await this.shiftsApi.listForCurrentUser(500);
      this.all.set(rows.filter((r): r is AdminShift & { kind: 'admin' } => r.kind === 'admin'));
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
