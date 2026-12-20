import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonButton, IonContent, IonInput, IonLabel, IonSegment, IonSegmentButton, IonSpinner } from '@ionic/angular/standalone';
import { AuthService } from '../../core/auth.service';
import { errorMessage, indianMobileValidator } from '../../core/validators';

@Component({
  selector: 'app-forgot-password',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, IonContent, IonInput, IonButton, IonSegment, IonSegmentButton, IonLabel, IonSpinner],
  template: `
    <ion-content>
      <div class="auth-wrap">
        <div class="auth-card md-card">
          <div class="auth-brand"><img src="assets/logo.svg" alt="" /> MediDuty</div>
          <h1 class="md-h1">Recover your account</h1>
          <p class="md-sub">Reset by email link, or verify with an SMS OTP to your registered mobile.</p>

          <ion-segment [value]="mode()" (ionChange)="setMode($event.detail.value)">
            <ion-segment-button value="email"><ion-label>Email link</ion-label></ion-segment-button>
            <ion-segment-button value="phone"><ion-label>Mobile OTP</ion-label></ion-segment-button>
          </ion-segment>

          @if (mode() === 'email') {
            <form [formGroup]="emailForm" (ngSubmit)="sendEmail()" style="margin-top: 16px">
              <ion-input formControlName="email" type="email" label="Registered email" labelPlacement="floating" fill="outline"></ion-input>
              <ion-button type="submit" expand="block" [disabled]="busy() || emailForm.invalid">
                @if (busy()) { <ion-spinner name="dots"></ion-spinner> } @else { Send reset link }
              </ion-button>
            </form>
          } @else {
            <form [formGroup]="phoneForm" (ngSubmit)="submitPhone()" style="margin-top: 16px">
              <ion-input formControlName="phone" type="tel" inputmode="numeric" label="Registered mobile (+91)" labelPlacement="floating" fill="outline" [readonly]="otpSent()"></ion-input>
              @if (otpSent()) {
                <ion-input formControlName="otp" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code" label="6-digit OTP" labelPlacement="floating" fill="outline"></ion-input>
              }
              <ion-button type="submit" expand="block" [disabled]="busy() || phoneForm.controls.phone.invalid">
                @if (busy()) { <ion-spinner name="dots"></ion-spinner> } @else { {{ otpSent() ? 'Verify OTP' : 'Send OTP' }} }
              </ion-button>
            </form>
          }

          @if (message()) {
            <p class="md-success" role="status">{{ message() }}</p>
          }
          @if (error()) {
            <p class="md-error" role="alert">{{ error() }}</p>
          }

          <div class="auth-links"><a routerLink="/auth/login">Back to sign in</a></div>
        </div>
      </div>
    </ion-content>
  `,
})
export class ForgotPasswordPage {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly mode = signal<'email' | 'phone'>('email');
  protected readonly otpSent = signal(false);
  protected readonly busy = signal(false);
  protected readonly message = signal('');
  protected readonly error = signal('');

  protected readonly emailForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
  });
  protected readonly phoneForm = this.fb.nonNullable.group({
    phone: ['', [Validators.required, indianMobileValidator]],
    otp: [''],
  });

  protected setMode(v: string | number | undefined): void {
    this.mode.set(v === 'phone' ? 'phone' : 'email');
    this.message.set('');
    this.error.set('');
  }

  protected async sendEmail(): Promise<void> {
    if (this.emailForm.invalid) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.sendPasswordResetEmail(this.emailForm.getRawValue().email);
    } catch {
      /* Swallowed on purpose: the response must not reveal whether an account exists. */
    } finally {
      this.busy.set(false);
      this.message.set('If an account exists for that email, a reset link is on its way.');
    }
  }

  protected async submitPhone(): Promise<void> {
    const { phone, otp } = this.phoneForm.getRawValue();
    this.busy.set(true);
    this.error.set('');
    try {
      if (!this.otpSent()) {
        try {
          await this.auth.requestPhoneOtp(phone);
        } catch {
          /* Same reasoning as above: do not reveal whether the number is registered. */
        }
        this.otpSent.set(true);
        this.message.set('If this number is registered, an OTP has been sent by SMS.');
        return;
      }
      if (!/^\d{6}$/.test(otp)) {
        this.error.set('Enter the 6-digit OTP.');
        return;
      }
      await this.auth.verifyRecoveryOtp(phone, otp);
      await this.router.navigateByUrl('/auth/reset-password');
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
