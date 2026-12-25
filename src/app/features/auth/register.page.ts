import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonButton, IonCheckbox, IonContent, IonInput, IonSelect, IonSelectOption, IonSpinner } from '@ionic/angular';
import { AuthService, RegisterInput } from '../../core/auth.service';
import { ROLE_LABEL } from '../../core/models';
import { errorMessage, passwordsMatchValidator, strongPasswordValidator } from '../../core/validators';

type SelfServeRole = RegisterInput['role'];

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, IonContent, IonInput, IonButton, IonSelect, IonSelectOption, IonCheckbox, IonSpinner],
  template: `
    <ion-content>
      <div class="auth-wrap">
        <div class="auth-card md-card">
          <div class="auth-brand"><img src="assets/logo.svg" alt="" /> MediDuty</div>
          <h1 class="md-h1">Create your account</h1>
          <p class="md-sub">You will verify your credentials after signing up.</p>

          @if (done()) {
            <p class="md-success" role="status">
              Account created. Check your email to confirm your address, then sign in.
            </p>
            <a routerLink="/auth/login">Go to sign in</a>
          } @else {
            <form [formGroup]="form" (ngSubmit)="submit()">
              <ion-select formControlName="role" label="I am a" labelPlacement="floating" fill="outline" interface="popover">
                @for (r of roles; track r.value) {
                  <ion-select-option [value]="r.value">{{ r.label }}</ion-select-option>
                }
              </ion-select>
              <ion-input formControlName="fullName" label="Full name (as on your ID)" labelPlacement="floating" fill="outline" autocomplete="name"></ion-input>
              <ion-input formControlName="email" type="email" label="Email" labelPlacement="floating" fill="outline" autocomplete="email"></ion-input>
              <ion-input formControlName="password" type="password" label="Password" labelPlacement="floating" fill="outline" autocomplete="new-password"></ion-input>
              @if (form.controls.password.dirty && form.controls.password.errors?.['weakPassword']) {
                <p class="md-error">Password needs {{ form.controls.password.errors?.['weakPassword'].join(', ') }}.</p>
              }
              <ion-input formControlName="confirm" type="password" label="Confirm password" labelPlacement="floating" fill="outline" autocomplete="new-password"></ion-input>
              @if (form.errors?.['passwordMismatch'] && form.controls.confirm.dirty) {
                <p class="md-error">Passwords do not match.</p>
              }
              <ion-checkbox formControlName="consent" labelPlacement="end" justify="start">
                <span style="white-space: normal; font-size: 0.8rem">
                  I consent to MediDuty processing my identity and credential documents to verify me, as described in the
                  <a routerLink="/privacy" target="_blank">Privacy Policy</a> (DPDP Act, 2023). By signing up you also agree to the
                  <a routerLink="/terms" target="_blank">Terms and Conditions</a>.
                </span>
              </ion-checkbox>
              <ion-button type="submit" expand="block" style="margin-top: 12px" [disabled]="busy() || form.invalid">
                @if (busy()) { <ion-spinner name="dots"></ion-spinner> } @else { Create account }
              </ion-button>
            </form>
            @if (error()) {
              <p class="md-error" role="alert">{{ error() }}</p>
            }
            <div class="auth-links"><a routerLink="/auth/login">Already have an account? Sign in</a></div>
          }
        </div>
      </div>
    </ion-content>
  `,
})
export class RegisterPage {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);

  protected readonly roles: { value: SelfServeRole; label: string }[] = (
    ['DOCTOR', 'NURSE', 'PHARMACIST', 'WARD_BOY', 'HOSPITAL'] as SelfServeRole[]
  ).map((value) => ({ value, label: ROLE_LABEL[value] }));

  protected readonly busy = signal(false);
  protected readonly done = signal(false);
  protected readonly error = signal('');

  protected readonly form = this.fb.nonNullable.group(
    {
      role: this.fb.nonNullable.control<SelfServeRole>('DOCTOR', Validators.required),
      fullName: ['', [Validators.required, Validators.minLength(3)]],
      email: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required, strongPasswordValidator]],
      confirm: ['', Validators.required],
      consent: [false, Validators.requiredTrue],
    },
    { validators: passwordsMatchValidator('password', 'confirm') },
  );

  protected async submit(): Promise<void> {
    if (this.form.invalid) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const v = this.form.getRawValue();
      await this.auth.register({ email: v.email, password: v.password, fullName: v.fullName, role: v.role });
      this.done.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
