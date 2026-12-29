import { CurrencyPipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { HospitalShift, ShiftView } from '../../core/models';
import { LIVE_DATA_KINDS, NotificationService } from '../../core/notifications.service';
import { ShiftService } from '../../core/shift.service';
import { errorMessage } from '../../core/validators';
import { ShiftCardComponent } from '../../shared/shift-card.component';
import { VerificationBannerComponent } from '../../shared/verification-banner.component';

/** Hospital HR & Reception. Only the all-inclusive billed amount is ever shown — never a payout or a margin. */
@Component({
  selector: 'app-hospital-home',
  standalone: true,
  imports: [CurrencyPipe, ShiftCardComponent, VerificationBannerComponent],
  template: `
    <div class="md-page">
      <h1 class="md-h1">{{ name() }}</h1>
      <p class="md-sub">Hospital HR & Reception dashboard</p>

      <app-verification-banner />

      <div class="md-grid">
        <div class="md-card md-stat">
          <div class="label">Shifts posted</div>
          <div class="value">{{ all().length }}</div>
        </div>
        <div class="md-card md-stat">
          <div class="label">Open, awaiting staff</div>
          <div class="value">{{ open() }}</div>
        </div>
        <div class="md-card md-stat">
          <div class="label">Held in escrow</div>
          <div class="value">{{ escrow() | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
          <div class="hint">All-Inclusive Shift Rate • Escrow Protected</div>
        </div>
      </div>

      <h2 class="md-section-title">Latest shifts</h2>
      @if (error()) {
        <p class="md-error">{{ error() }}</p>
      } @else if (!recent().length) {
        <div class="md-card">No shifts posted yet.</div>
      } @else {
        <div class="md-grid" style="grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr))">
          @for (s of recent(); track s.id) {
            <app-shift-card [shift]="s" />
          }
        </div>
      }
    </div>
  `,
})
export class HospitalHomePage implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly shiftsApi = inject(ShiftService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  protected readonly all = signal<HospitalShift[]>([]);
  protected readonly error = signal('');

  protected readonly name = computed(() => this.auth.profile()?.full_name ?? 'Your hospital');
  protected readonly open = computed(() => this.all().filter((s) => s.status === 'OPEN').length);
  protected readonly escrow = computed(() =>
    this.all()
      .filter((s) => s.hospital_payment_status === 'ESCROW_LOCKED')
      .reduce((t, s) => t + s.hospital_billed_amount, 0),
  );
  protected readonly recent = computed<ShiftView[]>(() =>
    this.all()
      .slice(0, 3)
      .map((s) => ({ kind: 'hospital' as const, ...s })),
  );

  ngOnInit(): void {
    void this.load();
    this.offLive = this.notes.onLiveData(LIVE_DATA_KINDS, () => void this.load());
  }

  ngOnDestroy(): void {
    this.offLive?.();
  }

  private async load(): Promise<void> {
    try {
      const rows = await this.shiftsApi.listForCurrentUser(100);
      this.all.set(rows.filter((r): r is ShiftView & { kind: 'hospital' } => r.kind === 'hospital'));
      this.error.set('');
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }
}
