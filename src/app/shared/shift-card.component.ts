import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, input } from '@angular/core';
import { ROLE_LABEL, ShiftView } from '../core/models';
import { HOSPITAL_PAYMENT_META, PRACTITIONER_PAYMENT_META, SHIFT_STATUS_META } from '../core/payment-status';
import { StatusBadgeComponent } from './status-badge.component';

/**
 * Renders one shift for ONE audience. The `kind` discriminator decides which money fields exist
 * at all, so a practitioner card cannot show a billed amount and a hospital card cannot show a payout.
 * Only the admin card renders the full financial breakdown.
 */
@Component({
  selector: 'app-shift-card',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, StatusBadgeComponent],
  template: `
    @let s = shift();
    <article class="md-card shift">
      <header>
        <div>
          <strong>{{ roleLabel(s.role_required) }}</strong>
          <div class="when">{{ s.starts_at | date: 'EEE d MMM, h:mm a' }} – {{ s.ends_at | date: 'h:mm a' }}</div>
          @switch (s.kind) {
            @case ('practitioner') { <div class="who">{{ s.hospital_name }}</div> }
            @case ('hospital') { <div class="who">{{ s.practitioner_name || 'Awaiting a verified locum' }}</div> }
            @case ('admin') { <div class="who">{{ s.hospital_name }} → {{ s.practitioner_name || 'unassigned' }}</div> }
          }
        </div>
        <app-status-badge [label]="shiftMeta[s.status].label" [tone]="shiftMeta[s.status].tone" />
      </header>

      @switch (s.kind) {
        @case ('practitioner') {
          <div class="money">
            <div>
              <div class="cap">Your payout</div>
              <div class="amt">{{ s.practitioner_net_payout | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
            </div>
            @if (s.practitioner_payment_status; as ps) {
              <app-status-badge [label]="practMeta[ps].label" [tone]="practMeta[ps].tone" [hint]="practMeta[ps].hint" />
            }
          </div>
          @if (s.utr) {
            <div class="meta">UTR {{ s.utr }}@if (s.paid_at) { · {{ s.paid_at | date: 'd MMM, h:mm a' }} }</div>
          }
        }
        @case ('hospital') {
          <div class="money">
            <div>
              <div class="cap">All-Inclusive Shift Rate • Escrow Protected</div>
              <div class="amt">{{ s.hospital_billed_amount | currency: 'INR' : 'symbol' : '1.0-0' }}</div>
            </div>
            @if (s.hospital_payment_status; as hs) {
              <app-status-badge [label]="hospMeta[hs].label" [tone]="hospMeta[hs].tone" [hint]="hospMeta[hs].hint" />
            }
          </div>
        }
        @case ('admin') {
          <dl class="ledger">
            <dt>Hospital billed</dt><dd>{{ s.hospital_billed_amount | currency: 'INR' : 'symbol' : '1.0-2' }}</dd>
            <dt>Practitioner net payout</dt><dd>{{ s.practitioner_net_payout | currency: 'INR' : 'symbol' : '1.0-2' }}</dd>
            <dt>GST on margin</dt><dd>{{ s.gst_on_margin | currency: 'INR' : 'symbol' : '1.0-2' }}</dd>
            <dt>TDS 194J withheld</dt><dd>{{ s.tds_194j_deducted | currency: 'INR' : 'symbol' : '1.0-2' }}</dd>
            <dt>Net platform revenue</dt><dd class="rev">{{ s.net_platform_revenue | currency: 'INR' : 'symbol' : '1.0-2' }}</dd>
          </dl>
          <div class="badges">
            @if (s.hospital_payment_status; as hs) {
              <app-status-badge [label]="'Hospital: ' + hospMeta[hs].label" [tone]="hospMeta[hs].tone" />
            }
            @if (s.practitioner_payment_status; as ps) {
              <app-status-badge [label]="'Payout: ' + practMeta[ps].label" [tone]="practMeta[ps].tone" />
            }
            @if (s.payout_failed) {
              <app-status-badge label="Payout failed — retry needed" tone="danger" />
            }
          </div>
          @if (s.utr) { <div class="meta">UTR {{ s.utr }}</div> }
        }
      }
    </article>
  `,
  styles: [
    `
      .shift header {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        align-items: flex-start;
      }
      .when,
      .who,
      .meta,
      .cap {
        color: var(--md-muted);
        font-size: 0.8rem;
      }
      .money {
        display: flex;
        justify-content: space-between;
        align-items: flex-end;
        margin-top: 12px;
        gap: 8px;
      }
      .amt {
        font-size: 1.4rem;
        font-weight: 700;
      }
      .ledger {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 4px 12px;
        margin: 12px 0 8px;
        font-size: 0.85rem;
      }
      .ledger dt {
        color: var(--md-muted);
      }
      .ledger dd {
        margin: 0;
        text-align: right;
        font-variant-numeric: tabular-nums;
      }
      .ledger .rev {
        color: var(--md-verified);
        font-weight: 700;
      }
      .badges {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
    `,
  ],
})
export class ShiftCardComponent {
  readonly shift = input.required<ShiftView>();

  protected readonly shiftMeta = SHIFT_STATUS_META;
  protected readonly practMeta = PRACTITIONER_PAYMENT_META;
  protected readonly hospMeta = HOSPITAL_PAYMENT_META;

  protected roleLabel(r: keyof typeof ROLE_LABEL): string {
    return ROLE_LABEL[r];
  }
}
