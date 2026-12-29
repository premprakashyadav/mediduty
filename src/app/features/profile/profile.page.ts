import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner } from '@ionic/angular';
import { AuthService } from '../../core/auth.service';
import { hospitalShiftReceiptHtml, openDocument, practitionerReceiptHtml } from '../../core/documents';
import { Credential, HospitalShift, PractitionerShift, ReliabilityBreakdown, ROLE_LABEL, ShiftStatus, ShiftView } from '../../core/models';
import { LIVE_DATA_KINDS, NotificationService } from '../../core/notifications.service';
import { OperationsService } from '../../core/operations.service';
import { SHIFT_STATUS_META } from '../../core/payment-status';
import { ShiftService } from '../../core/shift.service';
import { SupabaseService } from '../../core/supabase.service';
import { VerificationService } from '../../core/verification/verification.service';
import { errorMessage, toE164India } from '../../core/validators';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { UiService } from '../../shared/ui.service';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [RouterLink, CurrencyPipe, DatePipe, FormsModule, ReactiveFormsModule, IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner, StatusBadgeComponent],
  template: `
    @let p = auth.profile();
    <div class="md-page">
      <h1 class="md-h1">Profile & history</h1>
      @if (p) {
        <p class="md-sub">{{ roles[p.role] }} · {{ p.email || p.phone }}</p>

        <h2 class="md-section-title">Details</h2>
        <form class="md-card" [formGroup]="form" (ngSubmit)="save()">
          <ion-input formControlName="full_name" [label]="p.role === 'HOSPITAL' ? 'Hospital / organisation name' : 'Full name'" labelPlacement="floating" fill="outline"></ion-input>
          @if (p.role !== 'ADMIN') {
            <ion-input formControlName="city" label="City" labelPlacement="floating" fill="outline"></ion-input>
            <ion-input formControlName="address" label="Address" labelPlacement="floating" fill="outline"></ion-input>
          }
          @if (isPractitioner()) {
            <ion-input formControlName="radius" type="number" label="Travel radius (km)" labelPlacement="floating" fill="outline"></ion-input>
            <ion-input formControlName="specialties" label="Specialties (comma separated)" labelPlacement="floating" fill="outline"></ion-input>
          }
          @if (msg()) { <p [class]="msgOk() ? 'md-success' : 'md-error'" role="status">{{ msg() }}</p> }
          <ion-button type="submit" [disabled]="saving() || form.invalid || form.pristine">Save changes</ion-button>
        </form>

        <h2 class="md-section-title">Mobile number</h2>
        <div class="md-card">
          <p class="muted">{{ p.phone ? 'Linked: ' + p.phone : 'No mobile linked. Link one to sign in with an OTP.' }}</p>
          <div class="inline">
            <ion-input [(ngModel)]="phone" type="tel" label="Mobile (+91)" labelPlacement="floating" fill="outline" [readonly]="otpSent()"></ion-input>
            @if (otpSent()) { <ion-input [(ngModel)]="otp" type="text" inputmode="numeric" maxlength="6" label="OTP" labelPlacement="floating" fill="outline"></ion-input> }
            <ion-button (click)="otpSent() ? confirmPhone() : sendPhoneOtp()" [disabled]="phoneBusy()">{{ otpSent() ? 'Verify' : 'Send OTP' }}</ion-button>
          </div>
        </div>

        @if (isPractitioner() || p.role === 'HOSPITAL') {
          <h2 class="md-section-title">Reliability</h2>
          <div class="md-grid">
            <div class="md-card md-stat"><div class="label">Reliability score</div><div class="value">{{ p.reliability_score }}</div></div>
            @if (rel(); as r) {
              <div class="md-card md-stat"><div class="label">Average rating</div><div class="value">{{ r.avg_rating ?? '—' }}</div><div class="hint">{{ r.ratings_count }} rating(s)</div></div>
              <div class="md-card md-stat"><div class="label">Completed</div><div class="value">{{ r.completed }}</div></div>
              <div class="md-card md-stat"><div class="label">No-shows / late withdrawals</div><div class="value">{{ r.no_shows }} / {{ r.late_withdrawals }}</div></div>
            }
          </div>
        }

        @if (p.role !== 'ADMIN') {
          <h2 class="md-section-title">Credential vault</h2>
          <div class="md-card">
            @for (c of creds(); track c.id) {
              <div class="item"><div><strong>{{ c.kind }}</strong><div class="muted">{{ c.identifier || '' }} {{ c.review_note ? '· ' + c.review_note : '' }}</div></div>
                <app-status-badge [label]="c.status" [tone]="c.status === 'VERIFIED' ? 'success' : c.status === 'REJECTED' || c.status === 'EXPIRED' ? 'danger' : 'warn'" /></div>
            } @empty { <div class="muted">Nothing submitted yet. <a routerLink="/app/verification">Start verification</a>.</div> }
            <p class="muted">Documents are stored privately and encrypted. Only MediDuty’s verification team can open them, via short-lived links.</p>
          </div>

          <h2 class="md-section-title">Shift history</h2>
          <div class="md-card filters">
            <ion-select [(ngModel)]="statusFilter" label="Status" labelPlacement="floating" fill="outline" interface="popover" (ionChange)="filterTick.set(filterTick() + 1)">
              <ion-select-option value="">All</ion-select-option>
              @for (s of statuses; track s) { <ion-select-option [value]="s">{{ meta[s].label }}</ion-select-option> }
            </ion-select>
            <input type="date" [(ngModel)]="from" (change)="filterTick.set(filterTick() + 1)" aria-label="From date" />
            <input type="date" [(ngModel)]="to" (change)="filterTick.set(filterTick() + 1)" aria-label="To date" />
          </div>
          @if (loading()) { <ion-spinner name="dots"></ion-spinner> }
          @else {
            <div class="md-card">
              @for (s of history(); track s.id) {
                <div class="item">
                  <div><strong>{{ s.kind === 'practitioner' ? s.hospital_name : (s.kind === 'hospital' ? (s.practitioner_name || 'Unassigned') : '') }}</strong>
                    <div class="muted">{{ s.starts_at | date: 'd MMM y, h:mm a' }}</div></div>
                  <div class="right">
                    @if (s.kind === 'practitioner') { <div>{{ s.practitioner_net_payout | currency: 'INR' : 'symbol' : '1.0-0' }}</div> }
                    @if (s.kind === 'hospital') { <div>{{ s.hospital_billed_amount | currency: 'INR' : 'symbol' : '1.0-0' }}</div> }
                    <app-status-badge [label]="meta[s.status].label" [tone]="meta[s.status].tone" />
                    @if (s.kind === 'practitioner' && s.practitioner_payment_status === 'PAID_SAME_DAY') { <ion-button size="small" fill="clear" (click)="receipt(s)">Receipt</ion-button> }
                    @if (s.kind === 'hospital' && s.hospital_payment_status === 'RELEASED_TO_STAFF') { <ion-button size="small" fill="clear" (click)="receipt(s)">Receipt</ion-button> }
                  </div>
                </div>
              } @empty { <div class="muted">No shifts match.</div> }
            </div>
          }
        }
      }
    </div>
  `,
  styles: [
    `.muted{color:var(--md-muted);font-size:.8rem}ion-input{margin-bottom:12px}.inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.inline ion-input{flex:1;min-width:180px;margin:0}
     .item{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--md-border)}.item:last-child{border:0}.right{text-align:right}
     .filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;align-items:center}.filters ion-select{flex:1;min-width:160px}
     input[type=date]{padding:12px;border-radius:8px;border:1px solid var(--md-border);background:var(--md-card);color:var(--md-text);font:inherit}`,
  ],
})
export class ProfilePage implements OnInit, OnDestroy {
  protected readonly auth = inject(AuthService);
  private readonly sb = inject(SupabaseService).client;
  private readonly fb = inject(FormBuilder);
  private readonly ui = inject(UiService);
  private readonly shiftsApi = inject(ShiftService);
  private readonly ops = inject(OperationsService);
  private readonly verification = inject(VerificationService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  protected readonly roles = ROLE_LABEL;
  protected readonly meta = SHIFT_STATUS_META;
  protected readonly statuses = Object.keys(SHIFT_STATUS_META) as ShiftStatus[];
  protected readonly creds = signal<Credential[]>([]);
  protected readonly rel = signal<ReliabilityBreakdown | null>(null);
  protected readonly all = signal<ShiftView[]>([]);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly msg = signal('');
  protected readonly msgOk = signal(true);
  protected readonly filterTick = signal(0);
  protected statusFilter = '';
  protected from = '';
  protected to = '';

  protected phone = '';
  protected otp = '';
  protected readonly otpSent = signal(false);
  protected readonly phoneBusy = signal(false);

  protected readonly isPractitioner = computed(() => !!this.auth.role() && !['HOSPITAL', 'ADMIN'].includes(this.auth.role() as string));

  protected readonly form = this.fb.nonNullable.group({
    full_name: ['', [Validators.required, Validators.minLength(2)]],
    city: [''],
    address: [''],
    radius: [null as number | null, [Validators.min(1), Validators.max(500)]],
    specialties: [''],
  });

  protected readonly history = computed(() => {
    this.filterTick();
    return this.all().filter((s) => {
      if (this.statusFilter && s.status !== this.statusFilter) return false;
      if (this.from && s.starts_at.slice(0, 10) < this.from) return false;
      if (this.to && s.starts_at.slice(0, 10) > this.to) return false;
      return true;
    });
  });

  async ngOnInit(): Promise<void> {
    const p = this.auth.profile();
    if (p) {
      this.form.reset({ full_name: p.full_name, city: p.city ?? '', address: p.address ?? '', radius: p.availability_radius_km, specialties: (p.specialties ?? []).join(', ') });
    }
    if (this.auth.role() === 'ADMIN') return void this.loading.set(false);
    await this.loadData();
    this.offLive = this.notes.onLiveData(LIVE_DATA_KINDS, () => void this.loadData());
  }

  ngOnDestroy(): void {
    this.offLive?.();
  }

  private async loadData(): Promise<void> {
    try {
      const [c, r, s] = await Promise.all([
        this.verification.listMine(),
        this.ops.reliability().catch(() => null),
        this.shiftsApi.listForCurrentUser(500),
      ]);
      this.creds.set(c);
      this.rel.set(r);
      this.all.set(s);
    } catch (e) {
      this.msg.set(errorMessage(e));
      this.msgOk.set(false);
    } finally {
      this.loading.set(false);
    }
  }

  protected async save(): Promise<void> {
    const p = this.auth.profile();
    if (!p || this.form.invalid) return;
    const v = this.form.getRawValue();
    this.saving.set(true);
    this.msg.set('');
    try {
      const patch: Record<string, unknown> = { full_name: v.full_name.trim() };
      if (p.role !== 'ADMIN') {
        patch['city'] = v.city.trim() || null;
        patch['address'] = v.address.trim() || null;
      }
      if (this.isPractitioner()) {
        patch['availability_radius_km'] = v.radius;
        patch['specialties'] = v.specialties.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20);
      }
      const { error } = await this.sb.from('profiles').update(patch).eq('id', p.id);
      if (error) throw new Error(error.message);
      await this.auth.loadProfile();
      this.form.markAsPristine();
      this.msg.set('Saved.');
      this.msgOk.set(true);
    } catch (e) {
      this.msg.set(errorMessage(e));
      this.msgOk.set(false);
    } finally {
      this.saving.set(false);
    }
  }

  protected async sendPhoneOtp(): Promise<void> {
    const e164 = toE164India(this.phone);
    if (!e164) return void this.ui.toast('Enter a valid Indian mobile number.', 'danger');
    this.phoneBusy.set(true);
    try {
      const { error } = await this.sb.auth.updateUser({ phone: e164 });
      if (error) throw new Error(error.message);
      this.otpSent.set(true);
      await this.ui.toast('OTP sent by SMS.', 'success');
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    } finally {
      this.phoneBusy.set(false);
    }
  }

  protected async confirmPhone(): Promise<void> {
    const e164 = toE164India(this.phone);
    if (!e164 || !/^\d{6}$/.test(this.otp)) return void this.ui.toast('Enter the 6-digit OTP.', 'danger');
    this.phoneBusy.set(true);
    try {
      const { error } = await this.sb.auth.verifyOtp({ phone: e164, token: this.otp, type: 'phone_change' });
      if (error) throw new Error(error.message);
      const p = this.auth.profile();
      if (p) await this.sb.from('profiles').update({ phone: e164 }).eq('id', p.id);
      await this.auth.loadProfile();
      this.otpSent.set(false);
      this.otp = '';
      this.phone = '';
      await this.ui.toast('Mobile number linked. You can now sign in with an OTP.', 'success');
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    } finally {
      this.phoneBusy.set(false);
    }
  }

  protected receipt(s: ShiftView): void {
    const name = this.auth.profile()?.full_name ?? '';
    const html = s.kind === 'practitioner' ? practitionerReceiptHtml(s as PractitionerShift, name) : hospitalShiftReceiptHtml(s as HospitalShift, name);
    if (!openDocument(html)) void this.ui.toast('Allow pop-ups to open the receipt.', 'danger');
  }
}
