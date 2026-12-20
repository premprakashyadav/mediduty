import { Injectable, signal } from '@angular/core';
import { Preferences } from '@capacitor/preferences';

export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'mediduty.theme';
const THEME_COLOR: Record<ThemeMode, string> = { light: '#0F766E', dark: '#090D16' };

/**
 * Persistent light/dark theme.
 * Priority: saved user choice (Capacitor Preferences) > OS `prefers-color-scheme`.
 * While no explicit choice is saved, OS changes are followed live.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly mode = signal<ThemeMode>('light');
  private hasUserChoice = false;

  async init(): Promise<void> {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    let saved: string | null = null;
    try {
      saved = (await Preferences.get({ key: STORAGE_KEY })).value;
    } catch {
      saved = null; // Preferences unavailable (e.g. blocked storage) — fall back to OS.
    }

    if (saved === 'light' || saved === 'dark') {
      this.hasUserChoice = true;
      this.apply(saved);
    } else {
      this.apply(media.matches ? 'dark' : 'light');
    }

    media.addEventListener('change', (e) => {
      if (!this.hasUserChoice) this.apply(e.matches ? 'dark' : 'light');
    });
  }

  async toggle(): Promise<void> {
    const next: ThemeMode = this.mode() === 'dark' ? 'light' : 'dark';
    this.hasUserChoice = true;
    this.apply(next);
    try {
      await Preferences.set({ key: STORAGE_KEY, value: next });
    } catch {
      /* non-fatal: theme still applies for this session */
    }
  }

  private apply(mode: ThemeMode): void {
    this.mode.set(mode);
    const root = document.documentElement;
    root.classList.toggle('ion-palette-dark', mode === 'dark');
    root.setAttribute('data-theme', mode);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[mode]);
  }
}
