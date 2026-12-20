import { Component, input } from '@angular/core';
import { Tone } from '../core/payment-status';

@Component({
  selector: 'app-status-badge',
  standalone: true,
  template: `<span class="md-badge" [class]="'md-badge tone-' + tone()" [attr.title]="hint() || null">{{ label() }}</span>`,
})
export class StatusBadgeComponent {
  readonly label = input.required<string>();
  readonly tone = input<Tone>('neutral');
  readonly hint = input<string>('');
}
