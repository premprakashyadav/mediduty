import { Injectable, computed, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { AuthService } from './auth.service';
import { AppNotification } from './models';
import { SupabaseService } from './supabase.service';

/** Notification kinds that mean "the data on screen may be stale — refetch".
 *  Mirrors the kinds inserted by public.notify() in the database migrations. */
export const LIVE_DATA_KINDS = [
  'SHIFT_AVAILABLE',
  'SHIFT_ACCEPTED',
  'SHIFT_CANCELLED',
  'PRACTITIONER_WITHDREW',
  'CHECKED_IN',
  'CHECKOUT_CONFIRMED',
  'NO_SHOW',
  'DISPUTE_FLAGGED',
  'DISPUTE_RESOLVED',
  'PAYOUT_ACCOUNT_NEEDED',
  'PAYOUT_SENT',
  'WALLET_TOPUP',
] as const;

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly sb = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);
  private channel: RealtimeChannel | null = null;
  private starting: Promise<void> | null = null;
  private startingGen = -1;
  private channelSeq = 0;
  private generation = 0;

  readonly items = signal<AppNotification[]>([]);
  readonly unread = computed(() => this.items().filter((n) => !n.read_at).length);
  /** Latest realtime notification payload (null until the first one arrives). */
  readonly lastEvent = signal<AppNotification | null>(null);

  private liveSubs = new Set<{ kinds: readonly string[]; cb: () => void; onResume: boolean; timer: ReturnType<typeof setTimeout> | null }>();

  constructor() {
    // The realtime socket can silently drop (backgrounded tab, network switch).
    // When the app returns to the foreground or the network comes back, subscribers
    // get one catch-up callback so views refetch instead of showing stale data.
    if (typeof window !== 'undefined') {
      const resume = () => this.liveSubs.forEach((s) => s.onResume && this.fire(s));
      window.addEventListener('online', resume);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') resume();
      });
    }
  }

  /**
   * Live-refresh hook for data pages. `cb` fires (debounced) when a realtime
   * notification of one of `kinds` arrives for this user, and — unless
   * `onResume: false` — whenever the app returns to the foreground or the
   * connection is restored.
   * Pass `kinds: []` for resume-only refresh (e.g. admin lists, which get no notifications).
   * Returns an unsubscribe function — call it from ngOnDestroy.
   */
  onLiveData(kinds: readonly string[], cb: () => void, opts: { onResume?: boolean } = {}): () => void {
    const sub = { kinds, cb, onResume: opts.onResume !== false, timer: null as ReturnType<typeof setTimeout> | null };
    this.liveSubs.add(sub);
    return () => {
      if (sub.timer) clearTimeout(sub.timer);
      this.liveSubs.delete(sub);
    };
  }

  /** Coalesce bursts (e.g. one action notifying many shifts) into a single refresh. */
  private fire(sub: { cb: () => void; timer: ReturnType<typeof setTimeout> | null }): void {
    if (sub.timer) clearTimeout(sub.timer);
    sub.timer = setTimeout(() => {
      sub.timer = null;
      sub.cb();
    }, 300);
  }

  start(): Promise<void> {
    const uid = this.auth.profile()?.id;
    if (!uid || this.channel) return Promise.resolve();
    // Serialize concurrent calls — profile() is re-set on every auth event.
    // A start() begun before the latest stop() belongs to an older generation
    // and must not satisfy a new start() request.
    if (this.starting && this.startingGen === this.generation) return this.starting;
    const gen = this.generation;
    this.startingGen = gen;
    this.starting = this.doStart(uid, gen).finally(() => {
      if (this.startingGen === gen) this.starting = null;
    });
    return this.starting;
  }

  private async doStart(uid: string, gen: number): Promise<void> {
    await this.refresh();
    if (this.channel || gen !== this.generation) return;
    // Unique topic per subscription: sb.channel() returns the existing (possibly
    // still-subscribed) channel for a duplicate topic, and .on() after subscribe()
    // throws "cannot add postgres_changes callbacks ... after subscribe()".
    const topic = `notifications:${uid}:${++this.channelSeq}`;
    this.channel = this.sb
      .channel(topic)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` },
        (p) => this.onRealtimePayload(p.new as AppNotification))
      .subscribe();
  }

  private onRealtimePayload(n: AppNotification): void {
    this.items.update((l) => [n, ...l]);
    this.lastEvent.set(n);
    this.liveSubs.forEach((s) => {
      if (s.kinds.includes(n.kind)) this.fire(s);
    });
  }

  stop(): void {
    this.generation++;
    if (this.channel) void this.sb.removeChannel(this.channel);
    this.channel = null;
    this.lastEvent.set(null);
    this.items.set([]);
  }

  async refresh(): Promise<void> {
    const { data } = await this.sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(50);
    this.items.set((data ?? []) as AppNotification[]);
  }

  async markAllRead(): Promise<void> {
    const ids = this.items().filter((n) => !n.read_at).map((n) => n.id);
    if (!ids.length) return;
    const { error } = await this.sb.rpc('mark_notifications_read', { p_ids: ids });
    if (error) return;
    const now = new Date().toISOString();
    this.items.update((l) => l.map((n) => (n.read_at ? n : { ...n, read_at: now })));
  }
}
