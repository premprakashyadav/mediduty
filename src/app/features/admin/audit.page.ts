import { DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { IonSpinner } from '@ionic/angular';
import { AdminService } from '../../core/admin.service';
import { AuditEntry } from '../../core/models';
import { NotificationService } from '../../core/notifications.service';
import { errorMessage } from '../../core/validators';

@Component({
  selector: 'app-admin-audit',
  standalone: true,
  imports: [DatePipe, IonSpinner],
  template: `
    <div class="md-page">
      <h1 class="md-h1">Audit trail</h1>
      <p class="md-sub">Append-only record of administrative actions.</p>
      @if (loading()) { <ion-spinner name="dots"></ion-spinner> }
      @else if (error()) { <p class="md-error" role="alert">{{ error() }}</p> }
      @else {
        <div class="md-card">
          @for (a of rows(); track a.id) {
            <div class="item">
              <div><strong>{{ a.action }}</strong> <span class="muted">on {{ a.target_name || '—' }}</span>
                <div class="muted">by {{ a.actor_name || 'system' }}@if (a.details['reason']) { · “{{ a.details['reason'] }}” }@if (a.details['note']) { · “{{ a.details['note'] }}” }</div></div>
              <div class="muted">{{ a.created_at | date: 'd MMM y, h:mm a' }}</div>
            </div>
          } @empty { No entries. }
        </div>
      }
    </div>
  `,
  styles: [`.item{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--md-border)}.item:last-child{border:0}.muted{color:var(--md-muted);font-size:.8rem}`],
})
export class AdminAuditPage implements OnInit, OnDestroy {
  private readonly api = inject(AdminService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;
  protected readonly rows = signal<AuditEntry[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');

  ngOnInit(): void {
    void this.load();
    // Admins receive no notifications — refresh when the app resumes.
    this.offLive = this.notes.onLiveData([], () => void this.load(true));
  }

  ngOnDestroy(): void {
    this.offLive?.();
  }

  private async load(silent = false): Promise<void> {
    if (!silent) this.loading.set(true);
    try {
      this.rows.set(await this.api.auditLog({ limit: 200 }));
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
