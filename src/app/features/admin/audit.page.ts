import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { IonSpinner } from '@ionic/angular/standalone';
import { AdminService } from '../../core/admin.service';
import { AuditEntry } from '../../core/models';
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
  styles: [`.item{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--md-border)}.item:last-child{border:0}.muted{color:var(--md-muted);font-size:.8rem}`],
})
export class AdminAuditPage implements OnInit {
  private readonly api = inject(AdminService);
  protected readonly rows = signal<AuditEntry[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  async ngOnInit(): Promise<void> {
    try {
      this.rows.set(await this.api.auditLog({ limit: 200 }));
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
