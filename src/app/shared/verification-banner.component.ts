import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/standalone';
import { AuthService } from '../core/auth.service';
import { VerificationStatus } from '../core/models';

const COPY: Record<Exclude<VerificationStatus, 'VERIFIED'>, string> = {
  NOT_STARTED: 'Complete verification to unlock shifts and payouts.',
  IN_PROGRESS: 'Verification in progress — a few items are still missing.',
  PENDING_REVIEW: 'All documents submitted. Our credentialing team is reviewing them.',
  REJECTED: 'One or more documents were rejected. Please re-submit them.',
};

@Component({
  selector: 'app-verification-banner',
  standalone: true,
  imports: [RouterLink, IonButton],
  template: `
    @if (message(); as m) {
      <div class="md-banner" role="status">
        <span style="flex: 1">{{ m }}</span>
        <ion-button size="small" routerLink="/app/verification">Open checklist</ion-button>
      </div>
    }
  `,
})
export class VerificationBannerComponent {
  private readonly auth = inject(AuthService);
  protected readonly message = computed(() => {
    const s = this.auth.profile()?.verification_status;
    return s && s !== 'VERIFIED' ? COPY[s] : null;
  });
}
