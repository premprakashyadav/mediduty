import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner } from '@ionic/angular';
import { AuthService } from '../../core/auth.service';
import { Credential, CredentialKind, CredentialStatus, UserRole } from '../../core/models';
import { NotificationService } from '../../core/notifications.service';
import { Tone } from '../../core/payment-status';
import { errorMessage } from '../../core/validators';
import { REQUIREMENTS, councilOptions } from '../../core/verification/requirements';
import { VerificationService } from '../../core/verification/verification.service';
import { StatusBadgeComponent } from '../../shared/status-badge.component';

const STATUS_META: Record<CredentialStatus | 'NONE', { label: string; tone: Tone }> = {
  NONE: { label: 'Not started', tone: 'neutral' },
  SUBMITTED: { label: 'Submitted', tone: 'info' },
  VERIFIED: { label: 'Verified', tone: 'success' },
  NEEDS_MANUAL_REVIEW: { label: 'In manual review', tone: 'warn' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  EXPIRED: { label: 'Expired', tone: 'danger' },
};

@Component({
  selector: 'app-verification',
  standalone: true,
  imports: [IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner, StatusBadgeComponent],
  template: `
    <div class="md-page">
      <h1 class="md-h1">{{ isHospital() ? 'Hospital KYB' : 'Verification checklist' }}</h1>
      <p class="md-sub">
        {{ progress().done }} of {{ progress().total }} required items verified. Documents are stored in an encrypted, private
        vault and opened only through short-lived secure links.
      </p>

      @if (message()) {
        <p [class]="messageIsError() ? 'md-error' : 'md-success'" role="status">{{ message() }}</p>
      }

      @for (r of reqs(); track r.kind) {
        @let c = latest()[r.kind];
        @let meta = metaFor(c?.status);
        <section class="md-card req">
          <div class="top">
            <div>
              <strong>{{ r.label }}</strong>@if (r.optional) { <span class="opt"> · optional</span> }
              <div class="hint">{{ r.hint }}</div>
              @if (c?.status === 'REJECTED' && c?.review_note) {
                <div class="md-error">Reviewer note: {{ c?.review_note }}</div>
              }
            </div>
            <app-status-badge [label]="meta.label" [tone]="meta.tone" />
          </div>

          @if (c?.status !== 'VERIFIED') {
            <ion-button size="small" fill="outline" (click)="toggle(r.kind)">
              {{ open() === r.kind ? 'Close' : c ? 'Update' : 'Start' }}
            </ion-button>
          }

          @if (open() === r.kind) {
            <div class="panel">
              @switch (r.input) {
                @case ('FILE') {
                  <input type="file" accept="image/jpeg,image/png,application/pdf" (change)="onFile($event, r.kind)" [disabled]="busy()" />
                  @if (role() === 'PHARMACIST' && r.kind === 'DEGREE') {
                    <p class="md-sub">Already in DigiLocker? After uploading your certificate, ask us to cross-check it there. An admin still approves it.</p>
                    <ion-button size="small" fill="outline" (click)="digilocker()" [disabled]="busy()">Check in DigiLocker</ion-button>
                  }
                }
                @case ('SELFIE') {
                  @if (native) {
                    <ion-button size="small" (click)="takeSelfie()" [disabled]="busy()">Open camera</ion-button>
                  } @else {
                    <input type="file" accept="image/*" capture="user" (change)="onFile($event, 'SELFIE')" [disabled]="busy()" />
                  }
                }
                @case ('COUNCIL') {
                  <ion-select label="Council" labelPlacement="floating" fill="outline" interface="popover" [value]="val('council')" (ionChange)="set('council', $event.detail.value)">
                    @for (o of councils(); track o) { <ion-select-option [value]="o">{{ o }}</ion-select-option> }
                  </ion-select>
                  <ion-input label="Registration number" labelPlacement="floating" fill="outline" [value]="val('regNo')" (ionInput)="set('regNo', $event.detail.value)"></ion-input>
                  <ion-input label="Registration year" labelPlacement="floating" fill="outline" inputmode="numeric" maxlength="4" [value]="val('regYear')" (ionInput)="set('regYear', $event.detail.value)"></ion-input>
                  <ion-button size="small" (click)="checkCouncil()" [disabled]="busy()">Verify registration</ion-button>
                }
                @case ('PAN') {
                  <ion-input label="PAN" labelPlacement="floating" fill="outline" maxlength="10" [value]="val('pan')" (ionInput)="set('pan', ($event.detail.value ?? '').toUpperCase())"></ion-input>
                  <ion-button size="small" (click)="checkPan()" [disabled]="busy()">Verify PAN</ion-button>
                }
                @case ('GSTIN') {
                  <ion-input label="GSTIN" labelPlacement="floating" fill="outline" maxlength="15" [value]="val('gstin')" (ionInput)="set('gstin', ($event.detail.value ?? '').toUpperCase())"></ion-input>
                  <ion-button size="small" (click)="checkGstin()" [disabled]="busy()">Verify GSTIN</ion-button>
                }
                @case ('AADHAAR') {
                  @if (!aadhaarRequestId()) {
                    <ion-input label="Aadhaar number" labelPlacement="floating" fill="outline" inputmode="numeric" maxlength="12" [value]="val('aadhaar')" (ionInput)="set('aadhaar', $event.detail.value)"></ion-input>
                    <ion-button size="small" (click)="aadhaarStart()" [disabled]="busy()">Send OTP</ion-button>
                  } @else {
                    <ion-input label="OTP sent to your Aadhaar-linked mobile" labelPlacement="floating" fill="outline" inputmode="numeric" maxlength="6" [value]="val('aadhaarOtp')" (ionInput)="set('aadhaarOtp', $event.detail.value)"></ion-input>
                    <ion-button size="small" (click)="aadhaarVerify()" [disabled]="busy()">Verify OTP</ion-button>
                  }
                }
                @case ('EMERGENCY') {
                  <ion-input label="Contact name" labelPlacement="floating" fill="outline" [value]="val('ecName')" (ionInput)="set('ecName', $event.detail.value)"></ion-input>
                  <ion-input label="Contact mobile" labelPlacement="floating" fill="outline" type="tel" [value]="val('ecPhone')" (ionInput)="set('ecPhone', $event.detail.value)"></ion-input>
                  <ion-input label="Relationship" labelPlacement="floating" fill="outline" [value]="val('ecRel')" (ionInput)="set('ecRel', $event.detail.value)"></ion-input>
                  <ion-button size="small" (click)="saveEmergency()" [disabled]="busy()">Save contact</ion-button>
                }
              }
              @if (busy()) { <ion-spinner name="dots"></ion-spinner> }
            </div>
          }
        </section>
      }
    </div>
  `,
  styles: [
    `
      .req {
        margin-bottom: 12px;
      }
      .top {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: 12px;
        align-items: flex-start;
      }
      .hint,
      .opt {
        color: var(--md-muted);
        font-size: 0.8rem;
      }
      .panel {
        margin-top: 12px;
        display: grid;
        gap: 8px;
        justify-items: start;
      }
      .panel ion-input,
      .panel ion-select {
        width: 100%;
      }
    `,
  ],
})
export class VerificationPage implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly api = inject(VerificationService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  protected readonly native = Capacitor.isNativePlatform();
  protected readonly credentials = signal<Credential[]>([]);
  protected readonly open = signal<CredentialKind | null>(null);
  protected readonly busy = signal(false);
  protected readonly message = signal('');
  protected readonly messageIsError = signal(false);
  protected readonly aadhaarRequestId = signal('');
  private readonly form = signal<Record<string, string>>({});

  protected readonly role = computed(() => (this.auth.role() ?? 'DOCTOR') as Exclude<UserRole, 'ADMIN'>);
  protected readonly isHospital = computed(() => this.role() === 'HOSPITAL');
  protected readonly reqs = computed(() => REQUIREMENTS[this.role()]);
  protected readonly councils = computed(() => councilOptions(this.role()));

  /** Newest credential per kind. */
  protected readonly latest = computed(() => {
    const out: Partial<Record<CredentialKind, Credential>> = {};
    for (const c of this.credentials()) if (!out[c.kind]) out[c.kind] = c; // list is newest-first
    return out;
  });

  protected readonly progress = computed(() => {
    const required = this.reqs().filter((r) => !r.optional);
    const done = required.filter((r) => this.latest()[r.kind]?.status === 'VERIFIED').length;
    return { done, total: required.length };
  });

  ngOnInit(): void {
    void this.reload();
    // Credential reviews do not notify the user — refresh on resume so an
    // admin's decision (and the recomputed verification_status) shows up.
    this.offLive = this.notes.onLiveData([], () => {
      void this.reload();
      void this.auth.loadProfile();
    });
  }

  ngOnDestroy(): void {
    this.offLive?.();
  }

  protected metaFor(s?: CredentialStatus) {
    return STATUS_META[s ?? 'NONE'];
  }
  protected val(k: string): string {
    return this.form()[k] ?? '';
  }
  protected set(k: string, v: unknown): void {
    this.form.update((f) => ({ ...f, [k]: v == null ? '' : String(v) }));
  }
  protected toggle(k: CredentialKind): void {
    this.open.update((cur) => (cur === k ? null : k));
    this.message.set('');
  }

  // --------------------------------- actions ---------------------------------

  protected async onFile(ev: Event, kind: CredentialKind): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await this.run(async () => {
      await this.api.uploadDocument(kind, file);
      return 'Uploaded. It is now with our credentialing team.';
    });
    input.value = '';
  }

  protected async takeSelfie(): Promise<void> {
    await this.run(async () => {
      await this.api.uploadDocument('SELFIE', await this.api.captureSelfie());
      return 'Selfie submitted.';
    });
  }

  protected async checkCouncil(): Promise<void> {
    const council = this.val('council');
    const registrationNumber = this.val('regNo').trim();
    const registrationYear = Number(this.val('regYear'));
    if (!council || !registrationNumber || !/^(19|20)\d{2}$/.test(this.val('regYear'))) {
      return this.fail('Choose a council and enter the registration number and a 4-digit year.');
    }
    await this.run(async () => this.describe(await this.api.councilCheck({ council, registrationNumber, registrationYear })));
  }

  protected async checkPan(): Promise<void> {
    const pan = this.val('pan');
    if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) return this.fail('Enter a valid 10-character PAN, e.g. ABCDE1234F.');
    await this.run(async () => this.describe(await this.api.panVerify(pan)));
  }

  protected async digilocker(): Promise<void> {
    await this.run(async () => this.describe(await this.api.digilockerPull()));
  }

  protected async checkGstin(): Promise<void> {
    const gstin = this.val('gstin');
    if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) return this.fail('Enter a valid 15-character GSTIN.');
    await this.run(async () => this.describe(await this.api.gstinVerify(gstin)));
  }

  protected async aadhaarStart(): Promise<void> {
    const aadhaar = this.val('aadhaar');
    if (!/^[2-9]\d{11}$/.test(aadhaar)) return this.fail('Enter your 12-digit Aadhaar number.');
    await this.run(async () => {
      const { requestId } = await this.api.aadhaarStart(aadhaar);
      this.aadhaarRequestId.set(requestId);
      this.set('aadhaar', ''); // do not keep the number in memory longer than needed
      return 'OTP sent to your Aadhaar-linked mobile number.';
    });
  }

  protected async aadhaarVerify(): Promise<void> {
    const otp = this.val('aadhaarOtp');
    if (!/^\d{6}$/.test(otp)) return this.fail('Enter the 6-digit OTP.');
    await this.run(async () => {
      const res = await this.api.aadhaarVerify(this.aadhaarRequestId(), otp);
      this.aadhaarRequestId.set('');
      this.set('aadhaarOtp', '');
      return this.describe(res);
    });
  }

  protected async saveEmergency(): Promise<void> {
    const name = this.val('ecName').trim();
    const phone = this.val('ecPhone').trim();
    const rel = this.val('ecRel').trim();
    if (!name || !/^\+?\d{10,13}$/.test(phone.replace(/[\s-]/g, '')) || !rel) {
      return this.fail('Enter the contact’s name, a valid mobile number and your relationship.');
    }
    await this.run(async () => {
      await this.api.saveEmergencyContact(name, phone, rel);
      return 'Emergency contact saved.';
    });
  }

  // ---------------------------------- helpers ----------------------------------

  private describe(r: { status: CredentialStatus; message?: string }): string {
    if (r.message) return r.message;
    switch (r.status) {
      case 'VERIFIED': return 'Verified.';
      case 'NEEDS_MANUAL_REVIEW': return 'Submitted — this needs a manual review by our team.';
      case 'REJECTED': return 'We could not verify this. Please check the details and try again.';
      default: return 'Submitted.';
    }
  }

  private fail(msg: string): void {
    this.messageIsError.set(true);
    this.message.set(msg);
  }

  private async run(action: () => Promise<string>): Promise<void> {
    this.busy.set(true);
    this.message.set('');
    try {
      const ok = await action();
      this.messageIsError.set(false);
      this.message.set(ok);
      await this.reload();
      await this.auth.loadProfile(); // verification_status is recomputed by the database
    } catch (e) {
      this.fail(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  private async reload(): Promise<void> {
    try {
      this.credentials.set(await this.api.listMine());
    } catch (e) {
      this.fail(errorMessage(e));
    }
  }
}
