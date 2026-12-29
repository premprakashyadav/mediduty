import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner, IonTextarea } from '@ionic/angular';
import { AdminService } from '../../core/admin.service';
import {
  AccountStatus, AdminShift, AdminUserRow, AuditEntry, Credential, ReliabilityBreakdown, ROLE_LABEL, SuspensionDuration, UserRole,
  VerificationStatus,
} from '../../core/models';
import { NotificationService } from '../../core/notifications.service';
import { OperationsService } from '../../core/operations.service';
import { errorMessage } from '../../core/validators';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { UiService } from '../../shared/ui.service';

const PAGE = 20;

@Component({
  selector: 'app-admin-users',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, FormsModule, IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner, IonTextarea, StatusBadgeComponent],
  template: `
    <div class="md-page">
      <h1 class="md-h1">User management</h1>
      <p class="md-sub">Search, inspect and moderate accounts. Every action is written to the audit trail.</p>

      <div class="md-card filters">
        <ion-input [(ngModel)]="search" (keyup.enter)="reload()" label="Search name, email or phone" labelPlacement="floating" fill="outline"></ion-input>
        <ion-select [(ngModel)]="role" label="Role" labelPlacement="floating" fill="outline" interface="popover">
          <ion-select-option [value]="null">All roles</ion-select-option>
          @for (r of roleKeys; track r) { <ion-select-option [value]="r">{{ roleLabel[r] }}</ion-select-option> }
        </ion-select>
        <ion-select [(ngModel)]="status" label="Account" labelPlacement="floating" fill="outline" interface="popover">
          <ion-select-option [value]="null">Any</ion-select-option>
          <ion-select-option value="ACTIVE">Active</ion-select-option>
          <ion-select-option value="SUSPENDED">Suspended</ion-select-option>
        </ion-select>
        <ion-select [(ngModel)]="verification" label="Verification" labelPlacement="floating" fill="outline" interface="popover">
          <ion-select-option [value]="null">Any</ion-select-option>
          <ion-select-option value="VERIFIED">Verified</ion-select-option>
          <ion-select-option value="PENDING_REVIEW">Pending review</ion-select-option>
          <ion-select-option value="IN_PROGRESS">In progress</ion-select-option>
          <ion-select-option value="NOT_STARTED">Not started</ion-select-option>
          <ion-select-option value="REJECTED">Rejected</ion-select-option>
        </ion-select>
        <ion-button (click)="reload()">Search</ion-button>
      </div>

      @if (error()) { <p class="md-error" role="alert">{{ error() }}</p> }
      @if (loading()) { <ion-spinner name="dots"></ion-spinner> }
      @else {
        <p class="muted">{{ total() }} user(s)</p>
        <div class="md-card">
          @for (u of users(); track u.id) {
            <div class="user" [class.sel]="selected()?.id === u.id">
              <div class="line" (click)="select(u)" (keyup.enter)="select(u)" tabindex="0" role="button">
                <div>
                  <strong>{{ u.full_name }}</strong> <span class="muted">· {{ roleLabel[u.role] }}</span>
                  <div class="muted">{{ u.email || '—' }} · {{ u.phone || '—' }}</div>
                </div>
                <div class="badges">
                  <app-status-badge [label]="u.verification_status" [tone]="u.verification_status === 'VERIFIED' ? 'success' : ['PENDING_REVIEW','IN_PROGRESS'].includes(u.verification_status) ? 'warn' : u.verification_status === 'REJECTED' ? 'danger' : 'neutral'" />
                  <app-status-badge [label]="u.account_status" [tone]="u.account_status === 'ACTIVE' ? 'success' : 'danger'" />
                </div>
              </div>

              @if (selected()?.id === u.id) {
                <div class="detail">
                  @if (detailLoading()) { <ion-spinner name="dots"></ion-spinner> }
                  @else {
                    <div class="cols">
                      <section>
                        <h3>Profile</h3>
                        <div class="muted">Joined {{ u.created_at | date: 'd MMM y' }} · reliability {{ u.reliability_score }}</div>
                        @if (rel(); as r) {
                          <div class="muted">Avg rating {{ r.avg_rating ?? '—' }} ({{ r.ratings_count }}) · completed {{ r.completed }} · no-shows {{ r.no_shows }} · late withdrawals {{ r.late_withdrawals }}</div>
                        }
                        @if (u.account_status === 'SUSPENDED') {
                          <div class="md-error">Suspended {{ u.suspended_at | date: 'd MMM y' }}
                            {{ u.suspended_until ? 'until ' + (u.suspended_until | date: 'd MMM y') : 'permanently' }} — {{ u.suspension_reason }}</div>
                        }
                      </section>
                      <section>
                        <h3>Documents</h3>
                        @for (c of creds(); track c.id) {
                          <div class="muted">{{ c.kind }} — {{ c.status }}{{ c.identifier ? ' · ' + c.identifier : '' }}
                            @if (c.file_path) { <a href="#" (click)="open($event, c.file_path)">view</a> }</div>
                        } @empty { <div class="muted">None submitted.</div> }
                      </section>
                    </div>

                    <h3>Shifts</h3>
                    @for (s of userShifts(); track s.id) {
                      <div class="muted">{{ s.starts_at | date: 'd MMM y' }} · {{ s.status }} · {{ s.hospital_billed_amount | currency: 'INR' : 'symbol' : '1.0-0' }} billed
                        · {{ s.practitioner_payment_status ?? '—' }}{{ s.utr ? ' · UTR ' + s.utr : '' }}</div>
                    } @empty { <div class="muted">No shifts.</div> }

                    <h3>Audit trail</h3>
                    @for (a of audit(); track a.id) {
                      <div class="muted">{{ a.created_at | date: 'd MMM y, h:mm a' }} · {{ a.action }} · by {{ a.actor_name || 'system' }}
                        @if (a.details['reason']) { · “{{ a.details['reason'] }}” }</div>
                    } @empty { <div class="muted">No actions recorded.</div> }

                    <div class="actions">
                      @if (u.account_status === 'ACTIVE' && u.role !== 'ADMIN') {
                        <ion-button size="small" color="danger" (click)="panel.set(true)">Suspend / blacklist…</ion-button>
                      }
                      @if (u.account_status === 'SUSPENDED') {
                        <ion-button size="small" (click)="reinstate(u)">Reinstate</ion-button>
                      }
                    </div>

                    @if (panel()) {
                      <div class="panel md-card">
                        <h3>Suspend {{ u.full_name }}</h3>
                        <ion-select [(ngModel)]="duration" label="Duration" labelPlacement="floating" fill="outline" interface="popover">
                          <ion-select-option value="7_DAYS">7 days</ion-select-option>
                          <ion-select-option value="30_DAYS">30 days</ion-select-option>
                          <ion-select-option value="PERMANENT">Permanent blacklist</ion-select-option>
                        </ion-select>
                        <ion-textarea [(ngModel)]="reason" label="Reason (required — shown to the user)" labelPlacement="floating" fill="outline" [autoGrow]="true" maxlength="500"></ion-textarea>
                        <p class="muted">Their open shifts are cancelled, escrow is refunded and they are signed out of access immediately.</p>
                        <ion-button color="danger" [disabled]="!reason.trim() || busy()" (click)="suspend(u)">Confirm suspension</ion-button>
                        <ion-button fill="clear" (click)="panel.set(false)">Cancel</ion-button>
                      </div>
                    }
                  }
                </div>
              }
            </div>
          } @empty { No users match. }
        </div>

        <div class="pager">
          <ion-button fill="outline" size="small" [disabled]="offset() === 0" (click)="page(-1)">Previous</ion-button>
          <span class="muted">{{ offset() + 1 }}–{{ offset() + users().length }} of {{ total() }}</span>
          <ion-button fill="outline" size="small" [disabled]="offset() + PAGE >= total()" (click)="page(1)">Next</ion-button>
        </div>
      }
    </div>
  `,
  styles: [
    `.filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;align-items:center;margin-bottom:12px}
     .muted{color:var(--md-muted);font-size:.8rem}.user{border-bottom:1px solid var(--md-border);padding:10px 0}.user:last-child{border:0}
     .line{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;cursor:pointer}.badges{display:flex;gap:6px;flex-wrap:wrap;align-items:flex-start}
     .detail{padding:12px 0 4px}.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}h3{font-size:.9rem;margin:12px 0 4px}
     .actions{margin-top:12px}.panel{margin-top:12px}.panel ion-select,.panel ion-textarea{margin-bottom:12px}
     .pager{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;margin-top:12px}`,
  ],
})
export class AdminUsersPage implements OnInit, OnDestroy {
  private readonly api = inject(AdminService);
  private readonly ops = inject(OperationsService);
  private readonly ui = inject(UiService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;

  protected readonly PAGE = PAGE;
  protected readonly roleLabel = ROLE_LABEL;
  protected readonly roleKeys = Object.keys(ROLE_LABEL) as UserRole[];
  protected search = '';
  protected role: UserRole | null = null;
  protected status: AccountStatus | null = null;
  protected verification: VerificationStatus | null = null;
  protected duration: SuspensionDuration = '7_DAYS';
  protected reason = '';

  protected readonly users = signal<AdminUserRow[]>([]);
  protected readonly total = signal(0);
  protected readonly offset = signal(0);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly selected = signal<AdminUserRow | null>(null);
  protected readonly detailLoading = signal(false);
  protected readonly panel = signal(false);
  protected readonly creds = signal<Credential[]>([]);
  protected readonly rel = signal<ReliabilityBreakdown | null>(null);
  protected readonly userShifts = signal<AdminShift[]>([]);
  protected readonly audit = signal<AuditEntry[]>([]);

  ngOnInit(): void {
    void this.load();
    // Admins receive no notifications — refresh the list when the app resumes.
    this.offLive = this.notes.onLiveData([], () => void this.load(true));
  }

  ngOnDestroy(): void {
    this.offLive?.();
  }

  protected reload(): void {
    this.offset.set(0);
    void this.load();
  }
  protected page(dir: 1 | -1): void {
    this.offset.update((o) => Math.max(0, o + dir * PAGE));
    void this.load();
  }

  private async load(silent = false): Promise<void> {
    if (!silent) {
      this.loading.set(true);
      this.selected.set(null);
    }
    this.error.set('');
    try {
      const rows = await this.api.listUsers({ search: this.search, role: this.role, accountStatus: this.status, verification: this.verification, limit: PAGE, offset: this.offset() });
      this.users.set(rows);
      this.total.set(Number(rows[0]?.total_count ?? 0));
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }

  protected async select(u: AdminUserRow): Promise<void> {
    if (this.selected()?.id === u.id) return void this.selected.set(null);
    this.selected.set(u);
    this.panel.set(false);
    this.reason = '';
    this.detailLoading.set(true);
    try {
      const [creds, rel, shifts, audit] = await Promise.all([
        this.api.userCredentials(u.id),
        this.ops.reliability(u.id),
        this.api.shiftsForUser(u.id),
        this.api.auditLog({ targetId: u.id, limit: 30 }),
      ]);
      this.creds.set(creds);
      this.rel.set(rel);
      this.userShifts.set(shifts);
      this.audit.set(audit);
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    } finally {
      this.detailLoading.set(false);
    }
  }

  protected async open(ev: Event, path: string): Promise<void> {
    ev.preventDefault();
    try {
      window.open(await this.api.signedUrl(path), '_blank', 'noopener');
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    }
  }

  protected async suspend(u: AdminUserRow): Promise<void> {
    if (!(await this.ui.confirm('Suspend this account?', `${u.full_name} will lose access ${this.duration === 'PERMANENT' ? 'permanently' : 'for ' + this.duration.replace('_', ' ').toLowerCase()}.`, 'Suspend', true))) return;
    this.busy.set(true);
    try {
      await this.api.suspend(u.id, this.reason.trim(), this.duration);
      await this.ui.toast('Account suspended.', 'success');
      this.panel.set(false);
      await this.load();
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    } finally {
      this.busy.set(false);
    }
  }

  protected async reinstate(u: AdminUserRow): Promise<void> {
    const v = await this.ui.prompt('Reinstate ' + u.full_name, [{ name: 'note', label: 'Note (optional)' }], 'Reinstate');
    if (!v) return;
    try {
      await this.api.reinstate(u.id, v['note']);
      await this.ui.toast('Account reinstated.', 'success');
      await this.load();
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    }
  }
}
