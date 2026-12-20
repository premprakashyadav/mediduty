import { Component, inject, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner, IonTextarea } from '@ionic/angular/standalone';
import { PRACTITIONER_ROLES, ROLE_LABEL } from '../../core/models';
import { OperationsService } from '../../core/operations.service';
import { errorMessage } from '../../core/validators';
import { UiService } from '../../shared/ui.service';

function endAfterStart(g: AbstractControl): ValidationErrors | null {
  const s = g.get('startsAt')?.value as string;
  const e = g.get('endsAt')?.value as string;
  if (!s || !e) return null;
  return new Date(e) > new Date(s) ? null : { endBeforeStart: true };
}

@Component({
  selector: 'app-post-shift',
  standalone: true,
  imports: [ReactiveFormsModule, IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner, IonTextarea],
  template: `
    <div class="md-page" style="max-width:640px">
      <h1 class="md-h1">Post a shift</h1>
      <p class="md-sub">Enter one all-inclusive rate. Practitioners are paid out of it and the amount is held in escrow until checkout.</p>

      <form class="md-card" [formGroup]="form" (ngSubmit)="submit()">
        <ion-select formControlName="role" label="Role needed" labelPlacement="floating" fill="outline">
          @for (r of roles; track r) { <ion-select-option [value]="r">{{ label[r] }}</ion-select-option> }
        </ion-select>
        <ion-input formControlName="specialty" label="Specialty / department (optional)" labelPlacement="floating" fill="outline" maxlength="80"></ion-input>
        <label class="lbl">Starts</label>
        <input class="dt" type="datetime-local" formControlName="startsAt" [min]="minStart" />
        <label class="lbl">Ends</label>
        <input class="dt" type="datetime-local" formControlName="endsAt" [min]="minStart" />
        @if (form.hasError('endBeforeStart')) { <p class="md-error">The end time must be after the start time.</p> }
        <ion-input formControlName="billed" type="number" inputmode="decimal" label="All-Inclusive Shift Rate (₹)" labelPlacement="floating" fill="outline" helperText="Escrow protected"></ion-input>
        <ion-textarea formControlName="notes" label="Notes for the practitioner (optional)" labelPlacement="floating" fill="outline" maxlength="500" [autoGrow]="true"></ion-textarea>

        @if (error()) { <p class="md-error" role="alert">{{ error() }}</p> }
        <ion-button type="submit" expand="block" [disabled]="busy() || form.invalid">
          @if (busy()) { <ion-spinner name="dots"></ion-spinner> } @else { Save as draft }
        </ion-button>
        <p class="hint">The shift stays a draft until you fund it from your wallet. Only funded shifts are shown to practitioners.</p>
      </form>
    </div>
  `,
  styles: [
    `ion-input,ion-select,ion-textarea{margin-bottom:12px}.lbl{display:block;font-size:.8rem;color:var(--md-muted);margin:4px 0}
     .dt{width:100%;padding:12px;border-radius:8px;border:1px solid var(--md-border);background:var(--md-card);color:var(--md-text);margin-bottom:12px;font:inherit}
     .hint{color:var(--md-muted);font-size:.8rem;margin-top:12px}`,
  ],
})
export class PostShiftPage {
  private readonly fb = inject(FormBuilder);
  private readonly ops = inject(OperationsService);
  private readonly ui = inject(UiService);
  private readonly router = inject(Router);

  protected readonly roles = PRACTITIONER_ROLES;
  protected readonly label = ROLE_LABEL;
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly minStart = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  protected readonly form = this.fb.nonNullable.group(
    {
      role: [PRACTITIONER_ROLES[0], Validators.required],
      specialty: [''],
      startsAt: ['', Validators.required],
      endsAt: ['', Validators.required],
      billed: [null as number | null, [Validators.required, Validators.min(100), Validators.max(500000)]],
      notes: [''],
    },
    { validators: endAfterStart },
  );

  protected async submit(): Promise<void> {
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    this.busy.set(true);
    this.error.set('');
    try {
      await this.ops.postShift({
        role: v.role, startsAt: new Date(v.startsAt), endsAt: new Date(v.endsAt),
        billedAmount: Number(v.billed), specialty: v.specialty, notes: v.notes,
      });
      await this.ui.toast('Draft saved. Fund it to publish.', 'success');
      await this.router.navigateByUrl('/app/hospital-shifts');
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
