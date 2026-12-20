import { DatePipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { IonButton, IonContent, IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { callOutline, mailOutline, banOutline } from 'ionicons/icons';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/auth.service';

@Component({
  selector: 'app-suspended',
  standalone: true,
  imports: [DatePipe, IonContent, IonButton, IonIcon],
  template: `
    <ion-content>
      <div class="auth-wrap">
        <div class="auth-card md-card">
          <div class="auth-brand"><img src="assets/logo.svg" alt="" /> MediDuty</div>

          <div style="text-align: center">
            <ion-icon name="ban-outline" style="font-size: 48px; color: var(--md-danger)"></ion-icon>
            <h1 class="md-h1">Account Suspended</h1>
            <p class="md-sub">You cannot sign in to shifts, payouts or bookings while this suspension is active.</p>
          </div>

          @if (profile(); as p) {
            <dl class="facts">
              <dt>Reason</dt>
              <dd>{{ p.suspension_reason || 'Not specified' }}</dd>
              <dt>Suspended on</dt>
              <dd>{{ p.suspended_at ? (p.suspended_at | date: 'd MMM y, h:mm a') : '—' }}</dd>
              <dt>Duration</dt>
              <dd>
                @if (p.suspended_until) {
                  Until {{ p.suspended_until | date: 'd MMM y, h:mm a' }}
                } @else {
                  Permanent
                }
              </dd>
            </dl>
          }

          <ion-button expand="block" [href]="appealHref()">
            <ion-icon slot="start" name="mail-outline"></ion-icon>
            Appeal this decision
          </ion-button>
          <ion-button expand="block" fill="outline" [href]="'tel:' + phone">
            <ion-icon slot="start" name="call-outline"></ion-icon>
            Call support
          </ion-button>
          <ion-button expand="block" fill="clear" color="medium" (click)="logout()">Sign out</ion-button>
        </div>
      </div>
    </ion-content>
  `,
  styles: [
    `
      .facts {
        margin: 16px 0;
        display: grid;
        grid-template-columns: 110px 1fr;
        gap: 8px 12px;
        font-size: 0.9rem;
      }
      dt {
        color: var(--md-muted);
      }
      dd {
        margin: 0;
        font-weight: 600;
      }
    `,
  ],
})
export class SuspendedPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly profile = this.auth.profile;
  protected readonly phone = environment.supportPhone;

  constructor() {
    addIcons({ mailOutline, callOutline, banOutline });
  }

  protected readonly appealHref = computed(() => {
    const p = this.auth.profile();
    const subject = encodeURIComponent('MediDuty account suspension appeal');
    const body = encodeURIComponent(
      `Account ID: ${p?.id ?? ''}\nName: ${p?.full_name ?? ''}\n\nPlease describe why you believe this suspension should be reviewed:\n`,
    );
    return `mailto:${environment.supportEmail}?subject=${subject}&body=${body}`;
  });

  protected async logout(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/auth/login');
  }
}
