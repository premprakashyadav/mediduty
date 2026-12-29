import { CurrencyPipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { PractitionerShift, ROLE_LABEL, ShiftView, UserRole } from '../../core/models';
import { LIVE_DATA_KINDS, NotificationService } from '../../core/notifications.service';
import { ShiftService } from '../../core/shift.service';
import { errorMessage } from '../../core/validators';
import { ShiftCardComponent } from '../../shared/shift-card.component';
import { VerificationBannerComponent } from '../../shared/verification-banner.component';

const QUALIFICATIONS: Partial<Record<UserRole, string>> = {
  DOCTOR: 'MBBS · MD · MS · DNB · DM/MCh',
  NURSE: 'ANM · GNM · B.Sc Nursing · M.Sc Nursing — ICU / OT / Ward',
  PHARMACIST: 'D.Pharm · B.Pharm · Pharm.D — Retail & Hospital Pharmacy',
  WARD_BOY: 'General Duty Assistant · Patient Care · OT Runner',
};

/** One home for Doctor, Nurse, Pharmacist and Ward Boy / GDA. Practitioners only ever see their net payout. */
@Component({
  selector: 'app-practitioner-home',
  standalone: true,
  imports: [CurrencyPipe, ShiftCardComponent, VerificationBannerComponent],
  template: `
    <div class="md-page">
      <h1 class="md-h1">Hello, {{ firstName() }}</h1>
      <p class="md-sub">{{ roleLabel() }} · {{ qualifications() }}</p>

      <app-verification-banner />

      <div class="md-grid">
        <div class="md-card md-stat">
          <div class="label">Paid out</div>
          <div class="value">{{ paid() | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
          <div class="hint">Settled to your bank / UPI</div>
        </div>
        <div class="md-card md-stat">
          <div class="label">On the way</div>
          <div class="value">{{ pending() | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
          <div class="hint">Escrow funded or processing</div>
        </div>
        <div class="md-card md-stat">
          <div class="label">Reliability score</div>
          <div class="value">{{ reliability() }}<span style="font-size: 0.9rem">/100</span></div>
          <div class="hint">Based on attendance and ratings</div>
        </div>
      </div>

      <h2 class="md-section-title">Recent shifts</h2>
      @if (error()) {
        <p class="md-error">{{ error() }}</p>
      } @else if (!recent().length) {
        <div class="md-card">No shifts yet. Once you are verified, matching shifts will appear here.</div>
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
export class PractitionerHomePage implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly shiftsApi = inject(ShiftService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  private readonly all = signal<PractitionerShift[]>([]);
  protected readonly error = signal('');

  protected readonly firstName = computed(() => (this.auth.profile()?.full_name ?? '').split(' ')[0] || 'there');
  protected readonly roleLabel = computed(() => ROLE_LABEL[this.auth.role() ?? 'DOCTOR']);
  protected readonly qualifications = computed(() => QUALIFICATIONS[this.auth.role() ?? 'DOCTOR'] ?? '');
  protected readonly reliability = computed(() => this.auth.profile()?.reliability_score ?? 0);

  protected readonly paid = computed(() =>
    this.all().filter((s) => s.practitioner_payment_status === 'PAID_SAME_DAY').reduce((t, s) => t + s.practitioner_net_payout, 0),
  );
  protected readonly pending = computed(() =>
    this.all()
      .filter((s) => ['ESCROW_FUNDED', 'PENDING_CHECKOUT', 'PROCESSING_PAYOUT'].includes(s.practitioner_payment_status ?? ''))
      .reduce((t, s) => t + s.practitioner_net_payout, 0),
  );
  protected readonly recent = computed<ShiftView[]>(() =>
    this.all()
      .slice(0, 3)
      .map((s) => ({ kind: 'practitioner' as const, ...s })),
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
      const rows = await this.shiftsApi.listForCurrentUser(50);
      this.all.set(rows.filter((r): r is ShiftView & { kind: 'practitioner' } => r.kind === 'practitioner'));
      this.error.set('');
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }
}
