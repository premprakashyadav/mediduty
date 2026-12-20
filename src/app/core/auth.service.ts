import { Injectable, computed, inject, signal } from '@angular/core';
import { Session } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';
import { Profile, UserRole, isSuspendedNow } from './models';
import { toE164India } from './validators';

export interface RegisterInput {
  email: string;
  password: string;
  fullName: string;
  role: Exclude<UserRole, 'ADMIN'>;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly sb = inject(SupabaseService).client;

  readonly session = signal<Session | null>(null);
  readonly profile = signal<Profile | null>(null);
  readonly role = computed(() => this.profile()?.role ?? null);
  readonly suspended = computed(() => {
    const p = this.profile();
    return !!p && isSuspendedNow(p);
  });
  /** True while the user holds a recovery session (email link or SMS OTP) and must set a new password. */
  readonly recoveryMode = signal(typeof location !== 'undefined' && /type=recovery/.test(location.hash));

  private readonly ready: Promise<void>;

  constructor() {
    // Subscribe synchronously so the PASSWORD_RECOVERY event from the email link is not missed.
    this.sb.auth.onAuthStateChange((event, session) => {
      this.session.set(session);
      if (event === 'PASSWORD_RECOVERY') this.recoveryMode.set(true);
      if (event === 'SIGNED_OUT') {
        this.profile.set(null);
        this.recoveryMode.set(false);
      } else {
        // Never call supabase inside this callback directly (can deadlock) — defer.
        setTimeout(() => void this.loadProfile(), 0);
      }
    });
    this.ready = this.bootstrap();
  }

  whenReady(): Promise<void> {
    return this.ready;
  }

  private async bootstrap(): Promise<void> {
    const { data } = await this.sb.auth.getSession();
    this.session.set(data.session);
    await this.loadProfile();
  }

  async loadProfile(): Promise<Profile | null> {
    const {
      data: { session },
    } = await this.sb.auth.getSession();
    if (!session) {
      this.profile.set(null);
      return null;
    }
    const { data, error } = await this.sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
    if (error) throw error;
    this.profile.set((data as Profile | null) ?? null);
    return (data as Profile | null) ?? null;
  }

  // ------------------------------ sign in ------------------------------

  async signInWithPassword(email: string, password: string): Promise<Profile | null> {
    const { error } = await this.sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
    return this.loadProfile();
  }

  /** Sends an SMS OTP to an existing user. New accounts are created via register(), never via OTP. */
  async requestPhoneOtp(phone: string): Promise<void> {
    const e164 = toE164India(phone);
    if (!e164) throw new Error('Enter a valid 10-digit Indian mobile number.');
    const { error } = await this.sb.auth.signInWithOtp({ phone: e164, options: { shouldCreateUser: false } });
    if (error) throw error;
  }

  async verifyPhoneOtp(phone: string, token: string): Promise<Profile | null> {
    const e164 = toE164India(phone);
    if (!e164) throw new Error('Enter a valid 10-digit Indian mobile number.');
    const { error } = await this.sb.auth.verifyOtp({ phone: e164, token: token.trim(), type: 'sms' });
    if (error) throw error;
    return this.loadProfile();
  }

  async register(input: RegisterInput): Promise<{ needsEmailConfirmation: boolean }> {
    const { data, error } = await this.sb.auth.signUp({
      email: input.email.trim(),
      password: input.password,
      options: { data: { role: input.role, full_name: input.fullName.trim() } },
    });
    if (error) throw error;
    return { needsEmailConfirmation: !data.session };
  }

  // --------------------------- account recovery ---------------------------

  async sendPasswordResetEmail(email: string): Promise<void> {
    const { error } = await this.sb.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${location.origin}/auth/reset-password`,
    });
    if (error) throw error;
  }

  /** Phone recovery: verify the SMS OTP, which opens a session, then force the new-password screen. */
  async verifyRecoveryOtp(phone: string, token: string): Promise<void> {
    await this.verifyPhoneOtp(phone, token);
    this.recoveryMode.set(true);
  }

  /** Sets the new password, then revokes every session on every device so a stolen session cannot survive the reset. */
  async completePasswordReset(newPassword: string): Promise<void> {
    const { error } = await this.sb.auth.updateUser({ password: newPassword });
    if (error) throw error;
    await this.sb.auth.signOut({ scope: 'global' });
    this.recoveryMode.set(false);
  }

  async signOut(): Promise<void> {
    await this.sb.auth.signOut();
  }
}
