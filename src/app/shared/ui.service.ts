import { Injectable, inject } from '@angular/core';
import { AlertController, ToastController } from '@ionic/angular/standalone';

export interface PromptField {
  name: string;
  label: string;
  type?: 'text' | 'textarea' | 'number' | 'tel';
  required?: boolean;
  maxLength?: number;
  value?: string;
}

@Injectable({ providedIn: 'root' })
export class UiService {
  private readonly toasts = inject(ToastController);
  private readonly alerts = inject(AlertController);

  async toast(message: string, tone: 'success' | 'danger' | 'neutral' = 'neutral'): Promise<void> {
    const t = await this.toasts.create({
      message,
      duration: tone === 'danger' ? 5000 : 2600,
      position: 'bottom',
      color: tone === 'success' ? 'success' : tone === 'danger' ? 'danger' : undefined,
    });
    await t.present();
  }

  async confirm(header: string, message: string, ok = 'Confirm', destructive = false): Promise<boolean> {
    const a = await this.alerts.create({
      header,
      message,
      cssClass: destructive ? 'alert-destructive' : '',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: ok, role: 'confirm', cssClass: destructive ? 'alert-button-danger' : '' },
      ],
    });
    await a.present();
    return (await a.onDidDismiss()).role === 'confirm';
  }

  /** Shows a dialog with text inputs. Returns the values, or null if cancelled. Required fields must be non-empty. */
  async prompt(header: string, fields: PromptField[], ok = 'Submit', message?: string): Promise<Record<string, string> | null> {
    for (;;) {
      const a = await this.alerts.create({
        header,
        message,
        inputs: fields.map((f) => ({
          name: f.name,
          type: f.type ?? 'text',
          placeholder: f.label + (f.required ? ' (required)' : ''),
          value: f.value ?? '',
          attributes: { maxlength: f.maxLength ?? 500 },
        })),
        buttons: [{ text: 'Cancel', role: 'cancel' }, { text: ok, role: 'confirm' }],
      });
      await a.present();
      const res = await a.onDidDismiss();
      if (res.role !== 'confirm') return null;
      const values = (res.data?.values ?? {}) as Record<string, string>;
      const missing = fields.find((f) => f.required && !String(values[f.name] ?? '').trim());
      if (!missing) return values;
      await this.toast(`${missing.label} is required.`, 'danger');
      fields = fields.map((f) => ({ ...f, value: values[f.name] ?? '' }));
    }
  }
}
