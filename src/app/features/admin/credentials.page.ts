import { DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { IonButton, IonSpinner } from '@ionic/angular';
import { AdminService } from '../../core/admin.service';
import { CredentialQueueItem, ROLE_LABEL } from '../../core/models';
import { NotificationService } from '../../core/notifications.service';
import { errorMessage } from '../../core/validators';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { UiService } from '../../shared/ui.service';

@Component({
  selector: 'app-admin-credentials',
  standalone: true,
  imports: [DatePipe, IonButton, IonSpinner, StatusBadgeComponent],
  template: `
    <div class="md-page">
      <h1 class="md-h1">Credential review</h1>
      <p class="md-sub">Items that automatic primary-source checks could not clear. Open the document, compare it with the registry record, then decide.</p>
      @if (loading()) { <ion-spinner name="dots"></ion-spinner> }
      @else if (error()) { <p class="md-error" role="alert">{{ error() }}</p> }
      @else if (!items().length) { <div class="md-card">The queue is empty.</div> }
      @else {
        <div class="md-grid" style="grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr))">
          @for (c of items(); track c.id) {
            <article class="md-card">
              <strong>{{ c.full_name }}</strong> <span class="muted">· {{ roles[c.role] }}</span>
              <div><app-status-badge [label]="c.kind" tone="info" /> <app-status-badge [label]="c.status" tone="warn" /></div>
              <div class="muted">Submitted {{ c.created_at | date: 'd MMM y, h:mm a' }}</div>
              @if (c.identifier) { <div class="muted">ID: {{ c.identifier }}</div> }
              @if (c.issuing_body) { <div class="muted">{{ c.issuing_body }}{{ c.registration_year ? ', ' + c.registration_year : '' }}</div> }
              @if (c.metadata['reason']) { <div class="muted">Auto-check: {{ c.metadata['reason'] }}</div> }
              <div class="actions">
                @if (c.file_path) { <ion-button size="small" fill="outline" (click)="view(c.file_path)">View document</ion-button> }
                <ion-button size="small" (click)="approve(c)">Approve</ion-button>
                <ion-button size="small" color="danger" fill="outline" (click)="reject(c)">Reject</ion-button>
              </div>
            </article>
          }
        </div>
      }
    </div>
  `,
  styles: [`.muted{color:var(--md-muted);font-size:.8rem}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}`],
})
export class AdminCredentialsPage implements OnInit, OnDestroy {
  private readonly api = inject(AdminService);
  private readonly ui = inject(UiService);
  private readonly notes = inject(NotificationService);
  private offLive: (() => void) | null = null;
  protected readonly roles = ROLE_LABEL;
  protected readonly items = signal<CredentialQueueItem[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');

  ngOnInit(): void {
    void this.load();
    // Admins receive no notifications — refresh the queue when the app resumes.
    this.offLive = this.notes.onLiveData([], () => void this.load(true));
  }

  ngOnDestroy(): void {
    this.offLive?.();
  }

  protected async view(path: string): Promise<void> {
    try {
      window.open(await this.api.signedUrl(path), '_blank', 'noopener');
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    }
  }

  protected async approve(c: CredentialQueueItem): Promise<void> {
    if (!(await this.ui.confirm('Approve?', `Mark ${c.full_name}'s ${c.kind} as verified.`, 'Approve'))) return;
    await this.decide(c, 'VERIFIED');
  }
  protected async reject(c: CredentialQueueItem): Promise<void> {
    const v = await this.ui.prompt('Reject ' + c.kind, [{ name: 'note', label: 'Reason shown to the user', type: 'textarea', required: true }], 'Reject');
    if (v) await this.decide(c, 'REJECTED', v['note']);
  }
  private async decide(c: CredentialQueueItem, d: 'VERIFIED' | 'REJECTED', note?: string): Promise<void> {
    try {
      await this.api.reviewCredential(c.id, d, note);
      await this.ui.toast(d === 'VERIFIED' ? 'Approved.' : 'Rejected.', 'success');
      await this.load();
    } catch (e) {
      await this.ui.toast(errorMessage(e), 'danger');
    }
  }

  private async load(silent = false): Promise<void> {
    if (!silent) this.loading.set(true);
    try {
      this.items.set(await this.api.credentialQueue());
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
