import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { IonButton, IonContent } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/auth.service';
import { ROLE_HOME } from '../../core/models';
import { ThemeService } from '../../core/theme.service';

/** Header + footer shared by every public (signed-out) page. */
@Component({
  selector: 'app-public-layout',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, IonContent, IonButton],
  template: `
    <ion-content>
      <header class="pl-header">
        <a class="pl-brand" routerLink="/"><img src="assets/logo.svg" alt="" width="32" height="32" /> MediDuty</a>
        <nav aria-label="Main">
          <a routerLink="/" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: true }">Home</a>
          <a routerLink="/what-we-offer" routerLinkActive="on">What we offer</a>
          <a routerLink="/how-it-works" routerLinkActive="on">How it works</a>
          <a routerLink="/about" routerLinkActive="on">About</a>
        </nav>
        <div class="pl-actions">
          <ion-button size="small" fill="clear" (click)="theme.toggle()" aria-label="Toggle light or dark mode">Theme</ion-button>
          @if (auth.session()) {
            <ion-button size="small" [routerLink]="home()">Open app</ion-button>
          } @else {
            <ion-button size="small" fill="outline" routerLink="/auth/login">Sign in</ion-button>
            <ion-button size="small" routerLink="/auth/register">Get started</ion-button>
          }
        </div>
      </header>

      <main class="pl-main"><ng-content></ng-content></main>

      <footer class="pl-footer">
        <div class="pl-foot-grid">
          <div>
            <div class="pl-brand"><img src="assets/logo.svg" alt="" width="28" height="28" /> MediDuty</div>
            <p>Verified locum doctors, nurses, pharmacists and ward staff for hospitals across India.</p>
          </div>
          <div>
            <strong>Product</strong>
            <a routerLink="/what-we-offer">What we offer</a>
            <a routerLink="/how-it-works">How it works</a>
            <a routerLink="/auth/register">Create an account</a>
          </div>
          <div>
            <strong>Company</strong>
            <a routerLink="/about">About us</a>
            <a [href]="'mailto:' + env.supportEmail">{{ env.supportEmail }}</a>
            <span>{{ env.supportPhone }}</span>
          </div>
          <div>
            <strong>Legal</strong>
            <a routerLink="/privacy">Privacy policy</a>
            <a routerLink="/terms">Terms and conditions</a>
          </div>
        </div>
        <p class="pl-copy">© {{ year }} {{ env.platform.legalName }}. MediDuty connects healthcare facilities with independent professionals; it does not provide medical care.</p>
      </footer>
    </ion-content>
  `,
  styles: [
    `
      :host { display: block; position: relative; flex: 1; height: 100%; }
      .pl-header { display: flex; align-items: center; gap: 24px; padding: 12px max(16px, calc((100% - 1120px) / 2)); border-bottom: 1px solid var(--md-border);
        background: var(--md-card); position: sticky; top: 0; z-index: 5; flex-wrap: wrap; }
      .pl-brand { display: inline-flex; align-items: center; gap: 8px; font-weight: 800; font-size: 1.15rem; color: var(--md-text); text-decoration: none; }
      nav { display: flex; gap: 20px; flex: 1; flex-wrap: wrap; }
      nav a { color: var(--md-muted); text-decoration: none; font-weight: 600; padding: 6px 0; }
      nav a.on, nav a:hover { color: var(--md-primary); }
      .pl-actions { display: flex; gap: 4px; align-items: center; }
      .pl-main { background: var(--md-bg); color: var(--md-text); }
      .pl-footer { background: var(--md-card); border-top: 1px solid var(--md-border); padding: 40px max(16px, calc((100% - 1120px) / 2)) 24px; color: var(--md-text); }
      .pl-foot-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 28px; }
      .pl-foot-grid > div { display: flex; flex-direction: column; gap: 8px; }
      .pl-foot-grid a, .pl-foot-grid span, .pl-foot-grid p { color: var(--md-muted); text-decoration: none; margin: 0; }
      .pl-foot-grid a:hover { color: var(--md-primary); }
      .pl-copy { color: var(--md-muted); font-size: 0.8rem; margin: 28px 0 0; }
      /* Phones: nav drops to its own row so brand + actions stay on one line. */
      @media (max-width: 640px) {
        .pl-header { gap: 8px 16px; }
        .pl-header nav { order: 3; flex-basis: 100%; gap: 16px; }
        .pl-actions { margin-left: auto; }
      }
    `,
  ],
})
export class PublicLayoutComponent {
  protected readonly env = environment;
  protected readonly auth = inject(AuthService);
  protected readonly theme = inject(ThemeService);
  protected readonly year = new Date().getFullYear();
  protected home(): string {
    const r = this.auth.role();
    return r ? ROLE_HOME[r] : '/app';
  }
}
