import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner } from '@ionic/angular';
import { AuthService } from '../../core/auth.service';
import { hospitalStatementHtml, openDocument } from '../../core/documents';
import { HospitalShift, WalletTx } from '../../core/models';
import { LIVE_DATA_KINDS, NotificationService } from '../../core/notifications.service';
import { WalletService } from '../../core/operations.service';
import { HOSPITAL_PAYMENT_META } from '../../core/payment-status';
import { ShiftService } from '../../core/shift.service';
import { errorMessage } from '../../core/validators';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { UiService } from '../../shared/ui.service';

declare global {
  interface Window {
    Razorpay?: new (o: Record<string, unknown>) => { open: () => void; on: (e: string, cb: (r: unknown) => void) => void };
  }
}

const KIND_LABEL: Record<WalletTx['kind'], string> = { TOPUP: 'Wallet top-up', ESCROW_LOCK: 'Locked in escrow', REFUND: 'Refund' };

@Component({
  selector: 'app-billing',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, ReactiveFormsModule, IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner, StatusBadgeComponent],
  template: `
    <div class="md-page">
      <h1 class="md-h1">Billing & wallet</h1>
      <p class="md-sub">Top up your wallet, fund shifts into escrow, and download statements.</p>

      <div class="md-grid">
        <div class="md-card md-stat"><div class="label">Wallet balance</div><div class="value">{{ balance() | currency: 'INR' : 'symbol' : '1.0-2' }}</div>
          <div class="hint">Available to fund shifts</div></div>
        <div class="md-card md-stat"><div class="label">In escrow</div><div class="value">{{ escrowTotal() | currency: 'INR' : 'symbol' : '1.0-2' }}</div></div>
        <div class="md-card md-stat"><div class="label">Released this month</div><div class="value">{{ releasedMonth() | currency: 'INR' : 'symbol' : '1.0-2' }}</div></div>
      </div>

      <h2 class="md-section-title">Add money</h2>
      <form class="md-card topup" [formGroup]="form" (ngSubmit)="topUp()">
        <ion-input formControlName="amount" type="number" inputmode="decimal" label="Amount (₹500 – ₹5,00,000)" labelPlacement="floating" fill="outline"></ion-input>
        <ion-button type="submit" [disabled]="busy() || form.invalid">@if (busy()) { <ion-spinner name="dots"></ion-spinner> } @else { Add to wallet }</ion-button>
      </form>
      @if (error()) { <p class="md-error" role="alert">{{ error() }}</p> }

      <h2 class="md-section-title">Statements</h2>
      <div class="md-card topup">
        <ion-select [value]="month()" (ionChange)="month.set($event.detail.value)" label="Month" labelPlacement="floating" fill="outline">
          @for (m of months(); track m.key) { <ion-select-option [value]="m.key">{{ m.label }}</ion-select-option> }
        </ion-select>
        <ion-button fill="outline" (click)="statement()">Download statement</ion-button>
      </div>

      <h2 class="md-section-title">Wallet ledger</h2>
      @if (loading()) { <ion-spinner name="dots"></ion-spinner> }
      @else if (!txs().length) { <div class="md-card">No wallet activity yet.</div> }
      @else {
        <div class="md-card">
          @for (t of txs(); track t.id) {
            <div class="item">
              <div><strong>{{ kind[t.kind] }}</strong><div class="muted">{{ t.created_at | date: 'd MMM y, h:mm a' }}</div></div>
              <div class="right">
                <div [class.neg]="t.amount < 0">{{ t.amount | currency: 'INR' : 'symbol' : '1.0-2' }}</div>
                <div class="muted">Balance {{ t.balance_after | currency: 'INR' : 'symbol' : '1.0-2' }}</div>
              </div>
            </div>
          }
        </div>
      }

      <h2 class="md-section-title">Payment status by shift</h2>
      <div class="md-card">
        @for (s of shifts(); track s.id) {
          <div class="item">
            <div><strong>{{ s.practitioner_name || 'Unassigned' }}</strong><div class="muted">{{ s.starts_at | date: 'd MMM y, h:mm a' }}</div></div>
            <div class="right">
              <div>{{ s.hospital_billed_amount | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
              @if (s.hospital_payment_status; as hs) { <app-status-badge [label]="meta[hs].label" [tone]="meta[hs].tone" /> }
            </div>
          </div>
        } @empty { No shifts yet. }
      </div>
    </div>
  `,
  styles: [
    `.topup{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.topup ion-input,.topup ion-select{flex:1;min-width:200px}
     .item{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--md-border)}.item:last-child{border-bottom:0}
     .muted{color:var(--md-muted);font-size:.8rem}.right{text-align:right;font-variant-numeric:tabular-nums}.neg{color:var(--md-danger)}`,
  ],
})
export class BillingPage implements OnInit, OnDestroy {
  private readonly wallet = inject(WalletService);
  private readonly shiftsApi = inject(ShiftService);
  private readonly auth = inject(AuthService);
  private readonly ui = inject(UiService);
  private readonly fb = inject(FormBuilder);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;
  private destroyed = false;

  protected readonly meta = HOSPITAL_PAYMENT_META;
  protected readonly kind = KIND_LABEL;
  protected readonly balance = signal(0);
  protected readonly txs = signal<WalletTx[]>([]);
  protected readonly shifts = signal<HospitalShift[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly month = signal(new Date().toISOString().slice(0, 7));

  protected readonly form = this.fb.nonNullable.group({
    amount: [null as number | null, [Validators.required, Validators.min(500), Validators.max(500000)]],
  });

  protected readonly escrowTotal = computed(() =>
    this.shifts().filter((s) => s.hospital_payment_status === 'ESCROW_LOCKED').reduce((t, s) => t + s.hospital_billed_amount, 0));
  protected readonly releasedMonth = computed(() => this.releasedIn(this.month()).reduce((t, s) => t + s.hospital_billed_amount, 0));
  protected readonly months = computed(() => {
    const keys = new Set<string>([new Date().toISOString().slice(0, 7), ...this.shifts().map((s) => s.starts_at.slice(0, 7))]);
    return [...keys].sort().reverse().map((key) => ({ key, label: new Date(key + '-01').toLocaleString('en-IN', { month: 'long', year: 'numeric' }) }));
  });

  private releasedIn(key: string): HospitalShift[] {
    return this.shifts().filter((s) => s.hospital_payment_status === 'RELEASED_TO_STAFF' && s.starts_at.slice(0, 7) === key);
  }

  ngOnInit(): void {
    void this.load();
    this.offLive = this.notes.onLiveData(LIVE_DATA_KINDS, () => void this.load(false));
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.offLive?.();
  }

  protected statement(): void {
    const m = this.months().find((x) => x.key === this.month());
    const html = hospitalStatementHtml(this.releasedIn(this.month()), this.auth.profile()?.full_name ?? '', m?.label ?? this.month());
    if (!openDocument(html)) void this.ui.toast('Allow pop-ups to open the statement.', 'danger');
  }

  protected async topUp(): Promise<void> {
    if (this.form.invalid) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const r = await this.wallet.topUp(Number(this.form.getRawValue().amount));
      if (r.mode === 'mock') {
        await this.ui.toast('Test top-up credited (mock payments mode).', 'success');
        this.form.reset();
        await this.load(false);
      } else {
        await this.openCheckout(r.orderId, r.keyId, r.amountPaise);
      }
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** The wallet is credited by the verified server webhook — never by this callback — so we just poll for it. */
  private async openCheckout(orderId: string, keyId: string, amountPaise: number): Promise<void> {
    await this.loadScript('https://checkout.razorpay.com/v1/checkout.js');
    if (!window.Razorpay) throw new Error('Could not load the payment window. Check your connection.');
    const rz = new window.Razorpay({
      key: keyId, order_id: orderId, amount: amountPaise, currency: 'INR', name: 'MediDuty', description: 'Wallet top-up',
      handler: () => {
        void this.ui.toast('Payment received. Your wallet updates in a few seconds.', 'success');
        this.form.reset();
        void this.pollBalance();
      },
    });
    rz.on('payment.failed', () => void this.ui.toast('The payment did not go through. You have not been charged.', 'danger'));
    rz.open();
  }

  private async pollBalance(): Promise<void> {
    const before = this.balance();
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      if (this.destroyed) return;
      await this.load(false);
      if (this.balance() !== before) return;
    }
  }

  private loadScript(src: string): Promise<void> {
    if (document.querySelector(`script[src="${src}"]`)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.onload = () => resolve();
      el.onerror = () => reject(new Error('Could not load the payment window.'));
      document.head.appendChild(el);
    });
  }

  private async load(spinner = true): Promise<void> {
    if (spinner) this.loading.set(true);
    try {
      const [b, t, rows] = await Promise.all([this.wallet.balance(), this.wallet.transactions(), this.shiftsApi.listForCurrentUser()]);
      this.balance.set(b);
      this.txs.set(t);
      this.shifts.set(rows.filter((r): r is HospitalShift & { kind: 'hospital' } => r.kind === 'hospital'));
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
