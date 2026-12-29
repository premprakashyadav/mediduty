import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { IonButton, IonRefresher, IonRefresherContent, IonSegment, IonSegmentButton, IonLabel, IonSpinner } from '@ionic/angular';
import { PractitionerShift, ROLE_LABEL } from '../../core/models';
import { LIVE_DATA_KINDS, NotificationService } from '../../core/notifications.service';
import { OperationsService, WalletService } from '../../core/operations.service';
import { PRACTITIONER_PAYMENT_META, SHIFT_STATUS_META } from '../../core/payment-status';
import { ShiftService } from '../../core/shift.service';
import { errorMessage } from '../../core/validators';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { UiService } from '../../shared/ui.service';

type Tab = 'upcoming' | 'past';

@Component({
  selector: 'app-my-shifts',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, IonButton, IonRefresher, IonRefresherContent, IonSegment, IonSegmentButton, IonLabel, IonSpinner, StatusBadgeComponent],
  template: `
    <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content></ion-refresher-content></ion-refresher>
    <div class="md-page">
      <h1 class="md-h1">My shifts</h1>
      <p class="md-sub">Check in on arrival. At the end of the shift, show your arrival code to reception to release your payout.</p>

      <ion-segment [value]="tab()" (ionChange)="tab.set($event.detail.value === 'past' ? 'past' : 'upcoming')">
        <ion-segment-button value="upcoming"><ion-label>Upcoming & active</ion-label></ion-segment-button>
        <ion-segment-button value="past"><ion-label>History</ion-label></ion-segment-button>
      </ion-segment>

      @if (loading()) {
        <ion-spinner name="dots"></ion-spinner>
      } @else if (error()) {
        <p class="md-error" role="alert">{{ error() }}</p>
      } @else if (!visible().length) {
        <div class="md-card" style="margin-top:12px">Nothing here yet.</div>
      } @else {
        <div class="md-grid" style="grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); margin-top:12px">
          @for (s of visible(); track s.id) {
            <article class="md-card">
              <header>
                <div>
                  <strong>{{ s.hospital_name }}</strong>
                  <div class="muted">{{ s.starts_at | date: 'EEE d MMM, h:mm a' }} – {{ s.ends_at | date: 'h:mm a' }}</div>
                </div>
                <app-status-badge [label]="shiftMeta[s.status].label" [tone]="shiftMeta[s.status].tone" />
              </header>

              <div class="row">
                <div>
                  <div class="muted">Your payout</div>
                  <div class="amt">{{ s.practitioner_net_payout | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
                </div>
                @if (s.practitioner_payment_status; as ps) {
                  <app-status-badge [label]="payMeta[ps].label" [tone]="payMeta[ps].tone" [hint]="payMeta[ps].hint" />
                }
              </div>

              @if (s.arrival_code) {
                <div class="code">
                  <div class="muted">Arrival code — show to reception at checkout</div>
                  <div class="digits" aria-label="Arrival code">{{ s.arrival_code }}</div>
                </div>
              }
              @if (s.utr) { <div class="muted">UTR {{ s.utr }}@if (s.paid_at) { · {{ s.paid_at | date: 'd MMM, h:mm a' }} }</div> }
              @if (s.dispute_reason) { <div class="md-error">On hold: {{ s.dispute_reason }}</div> }

              <div class="actions">
                @if (s.status === 'CONFIRMED') {
                  <ion-button size="small" [disabled]="busy() === s.id" (click)="checkIn(s)">Check in</ion-button>
                  <ion-button size="small" fill="outline" color="danger" [disabled]="busy() === s.id" (click)="withdraw(s)">Withdraw</ion-button>
                }
                @if (s.status === 'COMPLETED' && s.practitioner_payment_status === 'PROCESSING_PAYOUT') {
                  <ion-button size="small" fill="outline" [disabled]="busy() === s.id" (click)="refreshPayout(s)">Refresh payout status</ion-button>
                }
                @if (s.status === 'COMPLETED' && s.rating_given === null) {
                  <ion-button size="small" fill="outline" (click)="rate(s)">Rate hospital</ion-button>
                }
                @if (['IN_PROGRESS', 'COMPLETED'].includes(s.status) && s.practitioner_payment_status !== 'ON_HOLD_DISPUTE' && s.practitioner_payment_status !== 'PAID_SAME_DAY') {
                  <ion-button size="small" fill="clear" color="medium" (click)="dispute(s)">Report a problem</ion-button>
                }
              </div>
            </article>
          }
        </div>
      }
    </div>
  `,
  styles: [
    `header{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px}.muted{color:var(--md-muted);font-size:.8rem}
     .row{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;margin-top:12px}.amt{font-size:1.4rem;font-weight:700}
     .code{margin-top:12px;padding:12px;border-radius:12px;background:color-mix(in srgb,var(--md-primary) 10%,transparent);text-align:center}
     .digits{font-size:2rem;font-weight:800;letter-spacing:.3em;font-variant-numeric:tabular-nums}
     .actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}`,
  ],
})
export class MyShiftsPage implements OnInit, OnDestroy {
  private readonly shiftsApi = inject(ShiftService);
  private readonly ops = inject(OperationsService);
  private readonly ui = inject(UiService);
  private readonly wallet = inject(WalletService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  protected readonly shiftMeta = SHIFT_STATUS_META;
  protected readonly payMeta = PRACTITIONER_PAYMENT_META;
  protected readonly roleLabel = ROLE_LABEL;
  protected readonly all = signal<PractitionerShift[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly busy = signal('');
  protected readonly tab = signal<Tab>('upcoming');

  protected readonly visible = computed(() => {
    const active = ['CONFIRMED', 'IN_PROGRESS'];
    const list = this.all().filter((s) => (this.tab() === 'upcoming' ? active.includes(s.status) || s.practitioner_payment_status === 'PROCESSING_PAYOUT' : !active.includes(s.status)));
    return this.tab() === 'upcoming' ? [...list].sort((a, b) => a.starts_at.localeCompare(b.starts_at)) : list;
  });

  ngOnInit(): void {
    void this.load();
    this.offLive = this.notes.onLiveData(LIVE_DATA_KINDS, () => void this.load(false));
  }

  ngOnDestroy(): void {
    this.offLive?.();
  }

  protected async refresh(ev: CustomEvent): Promise<void> {
    await this.load(false);
    (ev.target as HTMLIonRefresherElement).complete();
  }

  private async act(s: PractitionerShift, work: () => Promise<unknown>, ok: string): Promise<void> {
    this.busy.set(s.id);
    try {
      await work();
      await this.ui.toast(ok, 'success');
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    } finally {
      this.busy.set('');
      await this.load(false);
    }
  }

  protected checkIn(s: PractitionerShift): Promise<void> {
    return this.act(s, () => this.ops.checkIn(s.id), 'Checked in. Have a good shift.');
  }

  protected async withdraw(s: PractitionerShift): Promise<void> {
    if (!(await this.ui.confirm('Withdraw from this shift?', 'The shift goes back to the open feed. Late withdrawals lower your reliability score.', 'Withdraw', true))) return;
    await this.act(s, () => this.ops.withdraw(s.id), 'You have withdrawn from the shift.');
  }

  protected refreshPayout(s: PractitionerShift): Promise<void> {
    return this.act(s, () => this.wallet.processPayout(s.id), 'Payout status refreshed.');
  }

  protected async rate(s: PractitionerShift): Promise<void> {
    const v = await this.ui.prompt('Rate ' + s.hospital_name, [
      { name: 'stars', label: 'Stars (1–5)', type: 'number', required: true, maxLength: 1 },
      { name: 'comment', label: 'Comment', type: 'textarea' },
    ]);
    if (!v) return;
    const stars = Number(v['stars']);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) return void this.ui.toast('Enter a whole number from 1 to 5.', 'danger');
    await this.act(s, () => this.ops.rate(s.id, stars, v['comment']), 'Thanks for your rating.');
  }

  protected async dispute(s: PractitionerShift): Promise<void> {
    const v = await this.ui.prompt('Report a problem', [{ name: 'reason', label: 'What went wrong?', type: 'textarea', required: true }], 'Send to admin',
      'Your payout is placed on hold while an admin reviews this.');
    if (!v) return;
    await this.act(s, () => this.ops.dispute(s.id, v['reason']), 'Reported. An admin will review it.');
  }

  private async load(spinner = true): Promise<void> {
    if (spinner) this.loading.set(true);
    this.error.set('');
    try {
      const rows = await this.shiftsApi.listForCurrentUser();
      this.all.set(rows.filter((r): r is PractitionerShift & { kind: 'practitioner' } => r.kind === 'practitioner'));
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
