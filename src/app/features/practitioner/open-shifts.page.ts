import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonButton, IonRefresher, IonRefresherContent, IonSpinner } from '@ionic/angular';
import { AuthService } from '../../core/auth.service';
import { OpenShift, ROLE_LABEL } from '../../core/models';
import { LIVE_DATA_KINDS, NotificationService } from '../../core/notifications.service';
import { OperationsService } from '../../core/operations.service';
import { errorMessage } from '../../core/validators';
import { UiService } from '../../shared/ui.service';
import { VerificationBannerComponent } from '../../shared/verification-banner.component';

@Component({
  selector: 'app-open-shifts',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, IonButton, IonRefresher, IonRefresherContent, IonSpinner, VerificationBannerComponent],
  template: `
    <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content></ion-refresher-content></ion-refresher>
    <div class="md-page">
      <h1 class="md-h1">Open shifts</h1>
      <p class="md-sub">Escrow-funded {{ roleLabel() }} shifts. Your payout is what you receive — nothing is deducted at checkout.</p>
      <app-verification-banner />

      @if (loading()) {
        <ion-spinner name="dots"></ion-spinner>
      } @else if (error()) {
        <p class="md-error" role="alert">{{ error() }}</p>
      } @else if (!shifts().length) {
        <div class="md-card">
          No open shifts right now. We will notify you as soon as a hospital posts one that matches your role.
        </div>
      } @else {
        <div class="md-grid" style="grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr))">
          @for (s of shifts(); track s.id) {
            <article class="md-card">
              <strong>{{ s.hospital_name }}</strong>
              @if (s.hospital_city) { <span class="muted"> · {{ s.hospital_city }}</span> }
              <div class="muted">{{ s.starts_at | date: 'EEE d MMM, h:mm a' }} – {{ s.ends_at | date: 'h:mm a' }}</div>
              @if (s.specialty) { <div class="muted">{{ s.specialty }}</div> }
              @if (s.notes) { <p class="notes">{{ s.notes }}</p> }
              <div class="row">
                <div>
                  <div class="muted">Your payout</div>
                  <div class="amt">{{ s.practitioner_net_payout | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
                </div>
                <ion-button [disabled]="busyId() === s.id" (click)="accept(s)">Accept shift</ion-button>
              </div>
            </article>
          }
        </div>
      }
    </div>
  `,
  styles: [
    `.muted{color:var(--md-muted);font-size:.8rem}.amt{font-size:1.4rem;font-weight:700}
     .row{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;margin-top:12px}.notes{margin:8px 0 0;font-size:.85rem}`,
  ],
})
export class OpenShiftsPage implements OnInit, OnDestroy {
  private readonly ops = inject(OperationsService);
  private readonly auth = inject(AuthService);
  private readonly ui = inject(UiService);
  private readonly router = inject(Router);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  protected readonly shifts = signal<OpenShift[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly busyId = signal('');

  protected roleLabel(): string {
    const r = this.auth.role();
    return r ? ROLE_LABEL[r] : '';
  }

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

  protected async accept(s: OpenShift): Promise<void> {
    if (!(await this.ui.confirm('Accept this shift?', `${s.hospital_name} — you will be expected on site at the start time.`, 'Accept'))) return;
    this.busyId.set(s.id);
    try {
      await this.ops.acceptShift(s.id);
      await this.ui.toast('Shift confirmed. It is now under My shifts.', 'success');
      await this.router.navigateByUrl('/app/my-shifts');
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
      await this.load(false);
    } finally {
      this.busyId.set('');
    }
  }

  private async load(spinner = true): Promise<void> {
    if (spinner) this.loading.set(true);
    this.error.set('');
    try {
      this.shifts.set(await this.ops.openShifts());
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
