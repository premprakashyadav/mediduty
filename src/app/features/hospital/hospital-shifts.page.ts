import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButton, IonLabel, IonRefresher, IonRefresherContent, IonSegment, IonSegmentButton, IonSpinner } from '@ionic/angular';
import { AuthService } from '../../core/auth.service';
import { hospitalShiftReceiptHtml, openDocument } from '../../core/documents';
import { HospitalShift, ROLE_LABEL } from '../../core/models';
import { LIVE_DATA_KINDS, NotificationService } from '../../core/notifications.service';
import { OperationsService } from '../../core/operations.service';
import { HOSPITAL_PAYMENT_META, SHIFT_STATUS_META } from '../../core/payment-status';
import { ShiftService } from '../../core/shift.service';
import { errorMessage } from '../../core/validators';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { UiService } from '../../shared/ui.service';

type Tab = 'active' | 'history';

@Component({
  selector: 'app-hospital-shifts',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, RouterLink, IonButton, IonLabel, IonRefresher, IonRefresherContent, IonSegment, IonSegmentButton, IonSpinner, StatusBadgeComponent],
  template: `
    <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content></ion-refresher-content></ion-refresher>
    <div class="md-page">
      <div class="top">
        <div><h1 class="md-h1">Shifts</h1><p class="md-sub">Fund drafts, release payment at checkout, and review history.</p></div>
        <ion-button routerLink="/app/post-shift">Post a shift</ion-button>
      </div>

      <ion-segment [value]="tab()" (ionChange)="tab.set($event.detail.value === 'history' ? 'history' : 'active')">
        <ion-segment-button value="active"><ion-label>Active</ion-label></ion-segment-button>
        <ion-segment-button value="history"><ion-label>History</ion-label></ion-segment-button>
      </ion-segment>

      @if (loading()) { <ion-spinner name="dots"></ion-spinner> }
      @else if (error()) { <p class="md-error" role="alert">{{ error() }}</p> }
      @else if (!visible().length) { <div class="md-card" style="margin-top:12px">Nothing here yet.</div> }
      @else {
        <div class="md-grid" style="grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); margin-top:12px">
          @for (s of visible(); track s.id) {
            <article class="md-card">
              <header>
                <div>
                  <strong>{{ roles[s.role_required] }}</strong>@if (s.specialty) { <span class="muted"> · {{ s.specialty }}</span> }
                  <div class="muted">{{ s.starts_at | date: 'EEE d MMM, h:mm a' }} – {{ s.ends_at | date: 'h:mm a' }}</div>
                  <div class="muted">{{ s.practitioner_name || 'Awaiting a verified practitioner' }}@if (s.practitioner_score !== null) { · reliability {{ s.practitioner_score }} }</div>
                </div>
                <app-status-badge [label]="shiftMeta[s.status].label" [tone]="shiftMeta[s.status].tone" />
              </header>
              <div class="row">
                <div><div class="muted">All-Inclusive Shift Rate • Escrow Protected</div>
                  <div class="amt">{{ s.hospital_billed_amount | currency: 'INR' : 'symbol' : '1.0-0' }}</div></div>
                @if (s.hospital_payment_status; as hs) { <app-status-badge [label]="payMeta[hs].label" [tone]="payMeta[hs].tone" [hint]="payMeta[hs].hint" /> }
              </div>
              @if (s.dispute_reason) { <div class="md-error">Dispute: {{ s.dispute_reason }}</div> }

              <div class="actions">
                @if (s.status === 'OPEN' && s.hospital_payment_status === 'UNPAID_DRAFT') {
                  <ion-button size="small" [disabled]="busy() === s.id" (click)="fund(s)">Fund from wallet</ion-button>
                }
                @if (s.status === 'IN_PROGRESS' || (s.status === 'CONFIRMED' && s.practitioner_name)) {
                  @if (s.status === 'IN_PROGRESS') {
                    <ion-button size="small" [disabled]="busy() === s.id" (click)="checkout(s)">Confirm checkout</ion-button>
                  }
                  <ion-button size="small" fill="outline" color="warning" [disabled]="busy() === s.id" (click)="noShow(s)">Mark no-show</ion-button>
                }
                @if (['OPEN', 'CONFIRMED'].includes(s.status)) {
                  <ion-button size="small" fill="outline" color="danger" [disabled]="busy() === s.id" (click)="cancel(s)">Cancel</ion-button>
                }
                @if (s.status === 'COMPLETED' && s.rating_given === null && s.practitioner_name) {
                  <ion-button size="small" fill="outline" (click)="rate(s)">Rate</ion-button>
                }
                @if (s.status === 'COMPLETED' && s.hospital_payment_status === 'RELEASED_TO_STAFF') {
                  <ion-button size="small" fill="clear" (click)="receipt(s)">Receipt</ion-button>
                }
                @if (['IN_PROGRESS', 'COMPLETED'].includes(s.status) && s.hospital_payment_status === 'ESCROW_LOCKED') {
                  <ion-button size="small" fill="clear" color="medium" (click)="dispute(s)">Dispute</ion-button>
                }
              </div>
            </article>
          }
        </div>
      }
    </div>
  `,
  styles: [
    `.top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:12px}header{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px}
     .muted{color:var(--md-muted);font-size:.8rem}.row{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;margin-top:12px;gap:8px}
     .amt{font-size:1.4rem;font-weight:700}.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}`,
  ],
})
export class HospitalShiftsPage implements OnInit, OnDestroy {
  private readonly shiftsApi = inject(ShiftService);
  private readonly ops = inject(OperationsService);
  private readonly ui = inject(UiService);
  private readonly auth = inject(AuthService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  protected readonly roles = ROLE_LABEL;
  protected readonly shiftMeta = SHIFT_STATUS_META;
  protected readonly payMeta = HOSPITAL_PAYMENT_META;
  protected readonly all = signal<HospitalShift[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly busy = signal('');
  protected readonly tab = signal<Tab>('active');

  protected readonly visible = computed(() => {
    const active = ['OPEN', 'CONFIRMED', 'IN_PROGRESS'];
    const list = this.all().filter((s) => (this.tab() === 'active') === active.includes(s.status));
    return this.tab() === 'active' ? [...list].sort((a, b) => a.starts_at.localeCompare(b.starts_at)) : list;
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

  private async act(s: HospitalShift, work: () => Promise<unknown>, ok: string | ((r: unknown) => string)): Promise<void> {
    this.busy.set(s.id);
    try {
      const r = await work();
      await this.ui.toast(typeof ok === 'string' ? ok : ok(r), 'success');
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    } finally {
      this.busy.set('');
      await this.load(false);
    }
  }

  protected async fund(s: HospitalShift): Promise<void> {
    if (!(await this.ui.confirm('Fund this shift?', 'The all-inclusive rate is locked in escrow from your wallet and the shift is published to practitioners.', 'Fund'))) return;
    await this.act(s, () => this.ops.fundShift(s.id), 'Funded and published.');
  }

  protected async checkout(s: HospitalShift): Promise<void> {
    const v = await this.ui.prompt('Confirm checkout', [{ name: 'code', label: '6-digit arrival code', type: 'tel', required: true, maxLength: 6 }], 'Release payment',
      'Ask the practitioner for the code shown in their app. Payment is released as soon as it matches.');
    if (!v) return;
    this.busy.set(s.id);
    try {
      const r = await this.ops.confirmCheckout(s.id, v['code'].trim());
      if (r === 'OK') await this.ui.toast('Checkout confirmed. Payment released.', 'success');
      else if (r === 'LOCKED') await this.ui.toast('Too many wrong codes. Checkout is locked — contact support.', 'danger');
      else await this.ui.toast('That code does not match. Please try again.', 'danger');
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    } finally {
      this.busy.set('');
      await this.load(false);
    }
  }

  protected async noShow(s: HospitalShift): Promise<void> {
    if (!(await this.ui.confirm('Mark as no-show?', 'Your funds are refunded to your wallet and the practitioner’s reliability score is reduced.', 'Mark no-show', true))) return;
    await this.act(s, () => this.ops.markNoShow(s.id), 'Marked as no-show. Funds returned to your wallet.');
  }

  protected async cancel(s: HospitalShift): Promise<void> {
    const v = await this.ui.prompt('Cancel this shift?', [{ name: 'reason', label: 'Reason', required: true }], 'Cancel shift',
      'Cancelling within 24 hours of the start may not be eligible for a full refund.');
    if (!v) return;
    await this.act(s, () => this.ops.cancelShift(s.id, v['reason']), 'Shift cancelled.');
  }

  protected async rate(s: HospitalShift): Promise<void> {
    const v = await this.ui.prompt('Rate ' + (s.practitioner_name ?? 'practitioner'), [
      { name: 'stars', label: 'Stars (1–5)', type: 'number', required: true, maxLength: 1 },
      { name: 'comment', label: 'Comment', type: 'textarea' },
    ]);
    if (!v) return;
    const stars = Number(v['stars']);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) return void this.ui.toast('Enter a whole number from 1 to 5.', 'danger');
    await this.act(s, () => this.ops.rate(s.id, stars, v['comment']), 'Thanks for your rating.');
  }

  protected async dispute(s: HospitalShift): Promise<void> {
    const v = await this.ui.prompt('Raise a dispute', [{ name: 'reason', label: 'What went wrong?', type: 'textarea', required: true }], 'Send to admin',
      'Payment stays in escrow while an admin reviews.');
    if (!v) return;
    await this.act(s, () => this.ops.dispute(s.id, v['reason']), 'Dispute raised. An admin will review it.');
  }

  protected receipt(s: HospitalShift): void {
    if (!openDocument(hospitalShiftReceiptHtml(s, this.auth.profile()?.full_name ?? ''))) void this.ui.toast('Allow pop-ups to open the receipt.', 'danger');
  }

  private async load(spinner = true): Promise<void> {
    if (spinner) this.loading.set(true);
    this.error.set('');
    try {
      const rows = await this.shiftsApi.listForCurrentUser();
      this.all.set(rows.filter((r): r is HospitalShift & { kind: 'hospital' } => r.kind === 'hospital'));
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
