import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { IonButton, IonInput, IonSegment, IonSegmentButton, IonLabel, IonSpinner } from '@ionic/angular';
import { AuthService } from '../../core/auth.service';
import { openDocument, practitionerReceiptHtml } from '../../core/documents';
import { PayoutAccount, PractitionerShift } from '../../core/models';
import { LIVE_DATA_KINDS, NotificationService } from '../../core/notifications.service';
import { WalletService } from '../../core/operations.service';
import { PRACTITIONER_PAYMENT_META } from '../../core/payment-status';
import { ShiftService } from '../../core/shift.service';
import { errorMessage } from '../../core/validators';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { UiService } from '../../shared/ui.service';

@Component({
  selector: 'app-practitioner-wallet',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, ReactiveFormsModule, IonButton, IonInput, IonSegment, IonSegmentButton, IonLabel, IonSpinner, StatusBadgeComponent],
  template: `
    <div class="md-page">
      <h1 class="md-h1">Payments</h1>
      <p class="md-sub">Where your money goes, and everything you have been paid.</p>

      <div class="md-grid">
        <div class="md-card md-stat"><div class="label">Paid out</div><div class="value">{{ paidTotal() | currency: 'INR' : 'symbol' : '1.0-0' }}</div></div>
        <div class="md-card md-stat"><div class="label">In progress</div><div class="value">{{ pendingTotal() | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
          <div class="hint">Confirmed and processing</div></div>
        <div class="md-card md-stat"><div class="label">On hold</div><div class="value">{{ holdTotal() | currency: 'INR' : 'symbol' : '1.0-0' }}</div></div>
      </div>

      <h2 class="md-section-title">Payout account</h2>
      <div class="md-card">
        @if (account(); as a) {
          <div><strong>{{ a.display_label }}</strong>
            <app-status-badge [label]="a.verified ? 'Ready for payouts' : 'Unverified'" [tone]="a.verified ? 'success' : 'warn'" /></div>
          <p class="muted">Updated {{ a.updated_at | date: 'd MMM y' }}. Full account numbers are never stored by MediDuty.</p>
        } @else if (!loading()) {
          <div class="md-banner">Add a payout account to be paid. Without one, completed shifts wait in “Processing payout”.</div>
        }

        <ion-segment [value]="method()" (ionChange)="method.set($event.detail.value === 'BANK' ? 'BANK' : 'UPI')">
          <ion-segment-button value="UPI"><ion-label>UPI</ion-label></ion-segment-button>
          <ion-segment-button value="BANK"><ion-label>Bank account</ion-label></ion-segment-button>
        </ion-segment>

        @if (method() === 'UPI') {
          <form [formGroup]="upiForm" (ngSubmit)="saveUpi()" style="margin-top:12px">
            <ion-input formControlName="upi" label="UPI ID (name&#64;bank)" labelPlacement="floating" fill="outline" autocapitalize="off"></ion-input>
            <ion-button type="submit" [disabled]="saving() || upiForm.invalid">{{ account() ? 'Replace' : 'Save' }} UPI</ion-button>
          </form>
        } @else {
          <form [formGroup]="bankForm" (ngSubmit)="saveBank()" style="margin-top:12px">
            <ion-input formControlName="holderName" label="Account holder name" labelPlacement="floating" fill="outline"></ion-input>
            <ion-input formControlName="ifsc" label="IFSC" labelPlacement="floating" fill="outline" maxlength="11"></ion-input>
            <ion-input formControlName="accountNumber" type="tel" label="Account number" labelPlacement="floating" fill="outline" inputmode="numeric"></ion-input>
            <ion-button type="submit" [disabled]="saving() || bankForm.invalid">{{ account() ? 'Replace' : 'Save' }} bank account</ion-button>
          </form>
        }
        @if (error()) { <p class="md-error" role="alert">{{ error() }}</p> }
      </div>

      <h2 class="md-section-title">Payment history</h2>
      @if (loading()) {
        <ion-spinner name="dots"></ion-spinner>
      } @else if (!history().length) {
        <div class="md-card">No payments yet.</div>
      } @else {
        <div class="md-card list">
          @for (s of history(); track s.id) {
            <div class="item">
              <div>
                <strong>{{ s.hospital_name }}</strong>
                <div class="muted">{{ s.starts_at | date: 'd MMM y, h:mm a' }}@if (s.utr) { · UTR {{ s.utr }} }</div>
              </div>
              <div class="right">
                <div class="amt">{{ s.practitioner_net_payout | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
                @if (s.practitioner_payment_status; as ps) { <app-status-badge [label]="meta[ps].label" [tone]="meta[ps].tone" /> }
                @if (s.practitioner_payment_status === 'PAID_SAME_DAY') {
                  <ion-button size="small" fill="clear" (click)="receipt(s)">Receipt</ion-button>
                }
              </div>
            </div>
          }
        </div>
      }
    </div>
  `,
  styles: [
    `.muted{color:var(--md-muted);font-size:.8rem}.item{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--md-border)}
     .item:last-child{border-bottom:0}.right{text-align:right}.amt{font-weight:700}ion-input{margin-bottom:8px}`,
  ],
})
export class PractitionerWalletPage implements OnInit, OnDestroy {
  private readonly wallet = inject(WalletService);
  private readonly shiftsApi = inject(ShiftService);
  private readonly auth = inject(AuthService);
  private readonly ui = inject(UiService);
  private readonly fb = inject(FormBuilder);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  protected readonly meta = PRACTITIONER_PAYMENT_META;
  protected readonly account = signal<PayoutAccount | null>(null);
  protected readonly all = signal<PractitionerShift[]>([]);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly method = signal<'UPI' | 'BANK'>('UPI');

  protected readonly history = computed(() => this.all().filter((s) => s.practitioner_payment_status !== null));
  private readonly sum = (st: string[]) =>
    this.all().filter((s) => st.includes(s.practitioner_payment_status ?? '')).reduce((t, s) => t + s.practitioner_net_payout, 0);
  protected readonly paidTotal = computed(() => this.sum(['PAID_SAME_DAY']));
  protected readonly pendingTotal = computed(() => this.sum(['ESCROW_FUNDED', 'PENDING_CHECKOUT', 'PROCESSING_PAYOUT']));
  protected readonly holdTotal = computed(() => this.sum(['ON_HOLD_DISPUTE']));

  protected readonly upiForm = this.fb.nonNullable.group({
    upi: ['', [Validators.required, Validators.pattern(/^[\w.\-]{2,256}@[a-zA-Z]{2,64}$/)]],
  });
  protected readonly bankForm = this.fb.nonNullable.group({
    holderName: ['', [Validators.required, Validators.minLength(2)]],
    ifsc: ['', [Validators.required, Validators.pattern(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/)]],
    accountNumber: ['', [Validators.required, Validators.pattern(/^\d{9,18}$/)]],
  });

  ngOnInit(): void {
    void this.load();
    this.offLive = this.notes.onLiveData(LIVE_DATA_KINDS, () => void this.load());
  }

  ngOnDestroy(): void {
    this.offLive?.();
  }

  protected async saveUpi(): Promise<void> {
    await this.save(() => this.wallet.savePayoutAccount({ method: 'UPI', upi: this.upiForm.getRawValue().upi }), this.upiForm);
  }
  protected async saveBank(): Promise<void> {
    const v = this.bankForm.getRawValue();
    await this.save(() => this.wallet.savePayoutAccount({ method: 'BANK', holderName: v.holderName, ifsc: v.ifsc, accountNumber: v.accountNumber }), this.bankForm);
  }
  private async save(call: () => Promise<{ label: string }>, form: { reset: () => void }): Promise<void> {
    this.saving.set(true);
    this.error.set('');
    try {
      const r = await call();
      form.reset();
      await this.ui.toast(`Payout account saved: ${r.label}`, 'success');
      this.account.set(await this.wallet.payoutAccount());
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.saving.set(false);
    }
  }

  protected receipt(s: PractitionerShift): void {
    if (!openDocument(practitionerReceiptHtml(s, this.auth.profile()?.full_name ?? ''))) void this.ui.toast('Allow pop-ups to open the receipt.', 'danger');
  }

  private async load(): Promise<void> {
    try {
      const [acct, rows] = await Promise.all([this.wallet.payoutAccount(), this.shiftsApi.listForCurrentUser()]);
      this.account.set(acct);
      this.all.set(rows.filter((r): r is PractitionerShift & { kind: 'practitioner' } => r.kind === 'practitioner'));
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
