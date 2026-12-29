import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { IonRefresher, IonRefresherContent, IonSpinner } from '@ionic/angular';
import { AuthService } from '../../core/auth.service';
import { ShiftView } from '../../core/models';
import { LIVE_DATA_KINDS, NotificationService } from '../../core/notifications.service';
import { ShiftService } from '../../core/shift.service';
import { errorMessage } from '../../core/validators';
import { ShiftCardComponent } from '../../shared/shift-card.component';

@Component({
  selector: 'app-shifts',
  standalone: true,
  imports: [ShiftCardComponent, IonRefresher, IonRefresherContent, IonSpinner],
  template: `
    <ion-refresher slot="fixed" (ionRefresh)="refresh($event)">
      <ion-refresher-content></ion-refresher-content>
    </ion-refresher>

    <div class="md-page">
      <h1 class="md-h1">{{ title() }}</h1>
      <p class="md-sub">{{ subtitle() }}</p>

      @if (loading()) {
        <ion-spinner name="dots"></ion-spinner>
      } @else if (error()) {
        <p class="md-error" role="alert">{{ error() }}</p>
      } @else if (!shifts().length) {
        <div class="md-card">No shifts yet.</div>
      } @else {
        <div class="md-grid" style="grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr))">
          @for (s of shifts(); track s.id) {
            <app-shift-card [shift]="s" />
          }
        </div>
      }
    </div>
  `,
})
export class ShiftsPage implements OnInit, OnDestroy {
  private readonly shiftsApi = inject(ShiftService);
  private readonly auth = inject(AuthService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  protected readonly shifts = signal<ShiftView[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');

  protected title(): string {
    const r = this.auth.role();
    return r === 'ADMIN' ? 'Escrow & margin ledger' : r === 'HOSPITAL' ? 'Shifts & billing' : 'My shifts & payments';
  }
  protected subtitle(): string {
    const r = this.auth.role();
    return r === 'ADMIN'
      ? 'Full financial breakdown per shift. Visible to platform admins only.'
      : r === 'HOSPITAL'
        ? 'Every rate is all-inclusive and escrow protected.'
        : 'Your payout for each shift and where it is in the payment lifecycle.';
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

  private async load(showSpinner = true): Promise<void> {
    if (showSpinner) this.loading.set(true);
    this.error.set('');
    try {
      this.shifts.set(await this.shiftsApi.listForCurrentUser());
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
