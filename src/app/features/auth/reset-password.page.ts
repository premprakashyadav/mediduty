import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { IonButton, IonContent, IonInput, IonSpinner } from '@ionic/angular/standalone';
import { AuthService } from '../../core/auth.service';
import { errorMessage, passwordsMatchValidator, strongPasswordValidator } from '../../core/validators';

@Component({
  selector: 'app-reset-password',
  standalone: true,
  imports: [ReactiveFormsModule, IonContent, IonInput, IonButton, IonSpinner],
  template: `
    <ion-content>
      <div class="auth-wrap">
        <div class="auth-card md-card">
          <div class="auth-brand"><img src="assets/logo.svg" alt="" /> MediDuty</div>
          <h1 class="md-h1">Set a new password</h1>
          <p class="md-sub">For your security you will be signed out of all devices after this change.</p>

          <form [formGroup]="form" (ngSubmit)="submit()">
            <ion-input formControlName="password" type="password" autocomplete="new-password" label="New password" labelPlacement="floating" fill="outline"></ion-input>
            @if (form.controls.password.dirty && form.controls.password.errors?.['weakPassword']) {
              <p class="md-error">Password needs {{ form.controls.password.errors?.['weakPassword'].join(', ') }}.</p>
            }
            <ion-input formControlName="confirm" type="password" autocomplete="new-password" label="Confirm new password" labelPlacement="floating" fill="outline"></ion-input>
            @if (form.errors?.['passwordMismatch'] && form.controls.confirm.dirty) {
              <p class="md-error">Passwords do not match.</p>
            }
            <ion-button type="submit" expand="block" [disabled]="busy() || form.invalid">
              @if (busy()) { <ion-spinner name="dots"></ion-spinner> } @else { Update password }
            </ion-button>
          </form>

          @if (error()) {
            <p class="md-error" role="alert">{{ error() }}</p>
          }
        </div>
      </div>
    </ion-content>
  `,
})
export class ResetPasswordPage {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly form = this.fb.nonNullable.group(
    {
      password: ['', [Validators.required, strongPasswordValidator]],
      confirm: ['', Validators.required],
    },
    { validators: passwordsMatchValidator('password', 'confirm') },
  );

  protected async submit(): Promise<void> {
    if (this.form.invalid) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.completePasswordReset(this.form.getRawValue().password);
      await this.router.navigate(['/auth/login'], { queryParams: { reset: '1' } });
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
