import { CurrencyPipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AdminShift, ShiftView } from '../../core/models';
import { NotificationService } from '../../core/notifications.service';
import { ShiftService } from '../../core/shift.service';
import { errorMessage } from '../../core/validators';
import { ShiftCardComponent } from '../../shared/shift-card.component';

/** Platform Admin Command Center — the only place the full margin / GST / TDS breakdown appears. */
@Component({
  selector: 'app-admin-home',
  standalone: true,
  imports: [CurrencyPipe, RouterLink, ShiftCardComponent],
  template: `
    <div class="md-page">
      <h1 class="md-h1">Command Center</h1>
      <p class="md-sub">Escrow, margin and credentialing overview.</p>

      @if (error()) {
        <p class="md-error">{{ error() }}</p>
      }

      <div class="md-grid">
        <div class="md-card md-stat">
          <div class="label">Hospital billed</div>
          <div class="value">{{ totals().billed | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
        </div>
        <div class="md-card md-stat">
          <div class="label">Practitioner payouts</div>
          <div class="value">{{ totals().payout | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
        </div>
        <div class="md-card md-stat">
          <div class="label">GST on margin</div>
          <div class="value">{{ totals().gst | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
        </div>
        <div class="md-card md-stat">
          <div class="label">TDS 194J withheld</div>
          <div class="value">{{ totals().tds | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
        </div>
        <div class="md-card md-stat">
          <div class="label">Net platform revenue</div>
          <div class="value" style="color: var(--md-verified)">{{ totals().revenue | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
        </div>
        <div class="md-card md-stat">
          <div class="label">Credentials awaiting review</div>
          <div class="value">{{ pending() }}</div>
        </div>
        <div class="md-card md-stat">
          <div class="label">Failed payouts</div>
          <div class="value" [style.color]="failed() ? 'var(--md-danger)' : ''">{{ failed() }}</div>
        </div>
      </div>

      <h2 class="md-section-title">Latest ledger entries <a routerLink="/app/shifts" style="font-size: 0.8rem; margin-left: 8px">View all</a></h2>
      <div class="md-grid" style="grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr))">
        @for (s of recent(); track s.id) {
          <app-shift-card [shift]="s" />
        }
      </div>
    </div>
  `,
})
export class AdminHomePage implements OnInit, OnDestroy {
  private readonly shiftsApi = inject(ShiftService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  private readonly all = signal<AdminShift[]>([]);
  protected readonly pending = signal(0);
  protected readonly error = signal('');

  protected readonly totals = computed(() => {
    // Cancelled shifts carry no revenue.
    const live = this.all().filter((s) => s.status !== 'CANCELLED');
    const sum = (f: (s: AdminShift) => number) => live.reduce((t, s) => t + f(s), 0);
    return {
      billed: sum((s) => s.hospital_billed_amount),
      payout: sum((s) => s.practitioner_net_payout),
      gst: sum((s) => s.gst_on_margin),
      tds: sum((s) => s.tds_194j_deducted),
      revenue: sum((s) => s.net_platform_revenue),
    };
  });
  protected readonly failed = computed(() => this.all().filter((s) => s.payout_failed).length);
  protected readonly recent = computed<ShiftView[]>(() =>
    this.all()
      .slice(0, 4)
      .map((s) => ({ kind: 'admin' as const, ...s })),
  );

  ngOnInit(): void {
    void this.load();
    // Admins receive no notifications — refresh when the app resumes instead.
    this.offLive = this.notes.onLiveData([], () => void this.load());
  }

  ngOnDestroy(): void {
    this.offLive?.();
  }

  private async load(): Promise<void> {
    try {
      const rows = await this.shiftsApi.listForCurrentUser(500);
      this.all.set(rows.filter((r): r is ShiftView & { kind: 'admin' } => r.kind === 'admin'));
      this.error.set('');
    } catch (e) {
      this.error.set(errorMessage(e));
    }
    this.shiftsApi
      .pendingCredentialCount()
      .then((n) => this.pending.set(n))
      .catch((e) => this.error.set(errorMessage(e)));
  }
}
