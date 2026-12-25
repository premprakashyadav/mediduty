import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IonButton, IonContent, IonInput, IonLabel, IonSegment, IonSegmentButton, IonSpinner } from '@ionic/angular';
import { AuthService } from '../../core/auth.service';
import { ROLE_HOME } from '../../core/models';
import { errorMessage, indianMobileValidator } from '../../core/validators';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, IonContent, IonInput, IonButton, IonSegment, IonSegmentButton, IonLabel, IonSpinner],
  template: `
    <ion-content>
      <div class="auth-wrap">
        <div class="auth-card md-card">
          <div class="auth-brand"><img src="assets/logo.svg" alt="" /> MediDuty</div>
          <h1 class="md-h1">Welcome back</h1>
          <p class="md-sub">Sign in to hire or find verified medical shifts.</p>

          @if (notice()) {
            <p class="md-success">{{ notice() }}</p>
          }

          <ion-segment [value]="mode()" (ionChange)="setMode($event.detail.value)">
            <ion-segment-button value="email"><ion-label>Email</ion-label></ion-segment-button>
            <ion-segment-button value="phone"><ion-label>Mobile OTP</ion-label></ion-segment-button>
          </ion-segment>

          @if (mode() === 'email') {
            <form [formGroup]="emailForm" (ngSubmit)="submitEmail()" style="margin-top: 16px">
              <ion-input
                formControlName="email"
                type="email"
                autocomplete="username"
                label="Email"
                labelPlacement="floating"
                fill="outline"
              ></ion-input>
              <ion-input
                formControlName="password"
                type="password"
                autocomplete="current-password"
                label="Password"
                labelPlacement="floating"
                fill="outline"
              ></ion-input>
              <ion-button type="submit" expand="block" [disabled]="busy() || emailForm.invalid">
                @if (busy()) { <ion-spinner name="dots"></ion-spinner> } @else { Sign in }
              </ion-button>
            </form>
          } @else {
            <form [formGroup]="phoneForm" (ngSubmit)="submitPhone()" style="margin-top: 16px">
              <ion-input
                formControlName="phone"
                type="tel"
                inputmode="numeric"
                autocomplete="tel-national"
                label="Mobile number (+91)"
                labelPlacement="floating"
                fill="outline"
                [readonly]="otpSent()"
              ></ion-input>
              @if (otpSent()) {
                <ion-input
                  formControlName="otp"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  maxlength="6"
                  label="6-digit OTP"
                  labelPlacement="floating"
                  fill="outline"
                ></ion-input>
              }
              <ion-button type="submit" expand="block" [disabled]="busy() || phoneForm.controls.phone.invalid">
                @if (busy()) { <ion-spinner name="dots"></ion-spinner> } @else { {{ otpSent() ? 'Verify & sign in' : 'Send OTP' }} }
              </ion-button>
              @if (otpSent()) {
                <ion-button fill="clear" size="small" type="button" (click)="resetOtp()">Use a different number</ion-button>
              }
            </form>
          }

          @if (error()) {
            <p class="md-error" role="alert">{{ error() }}</p>
          }

          <div class="auth-links">
            <a routerLink="/auth/forgot-password">Forgot password?</a>
            <a routerLink="/auth/register">Create account</a>
          </div>
          <div class="auth-links">
            <a routerLink="/">Home</a>
            <a routerLink="/privacy">Privacy</a>
            <a routerLink="/terms">Terms</a>
          </div>
        </div>
      </div>
    </ion-content>
  `,
})
export class LoginPage {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly mode = signal<'email' | 'phone'>('email');
  protected readonly otpSent = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal(this.initialNotice());

  protected readonly emailForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });
  protected readonly phoneForm = this.fb.nonNullable.group({
    phone: ['', [Validators.required, indianMobileValidator]],
    otp: [''],
  });

  private initialNotice(): string {
    const q = this.route.snapshot.queryParamMap;
    if (q.get('reset') === '1') return 'Password updated. Please sign in with your new password.';
    if (q.get('error') === 'no-profile') return '';
    return '';
  }

  protected setMode(v: string | number | undefined): void {
    this.mode.set(v === 'phone' ? 'phone' : 'email');
    this.error.set('');
  }

  protected resetOtp(): void {
    this.otpSent.set(false);
    this.phoneForm.controls.otp.reset('');
  }

  protected async submitEmail(): Promise<void> {
    if (this.emailForm.invalid) return;
    await this.run(async () => {
      const { email, password } = this.emailForm.getRawValue();
      await this.auth.signInWithPassword(email, password);
    });
  }

  protected async submitPhone(): Promise<void> {
    const { phone, otp } = this.phoneForm.getRawValue();
    if (!this.otpSent()) {
      await this.run(async () => {
        await this.auth.requestPhoneOtp(phone);
        this.otpSent.set(true);
      }, false);
      return;
    }
    if (!/^\d{6}$/.test(otp)) {
      this.error.set('Enter the 6-digit OTP we sent you.');
      return;
    }
    await this.run(async () => {
      await this.auth.verifyPhoneOtp(phone, otp);
    });
  }

  /** Runs an auth action; on success routes to the returnUrl or the role's home (guards handle suspension). */
  private async run(action: () => Promise<void>, navigate = true): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
      if (!navigate) return;
      const profile = this.auth.profile();
      if (!profile) {
        await this.auth.signOut();
        this.error.set('Your account profile was not found. Please contact support.');
        return;
      }
      const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
      await this.router.navigateByUrl(returnUrl && returnUrl.startsWith('/app') ? returnUrl : ROLE_HOME[profile.role]);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
