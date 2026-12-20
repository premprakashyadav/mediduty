import { Injectable, computed, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { AuthService } from './auth.service';
import { AppNotification } from './models';
import { SupabaseService } from './supabase.service';

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly sb = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);
  private channel: RealtimeChannel | null = null;

  readonly items = signal<AppNotification[]>([]);
  readonly unread = computed(() => this.items().filter((n) => !n.read_at).length);

  async start(): Promise<void> {
    const uid = this.auth.profile()?.id;
    if (!uid || this.channel) return;
    await this.refresh();
    this.channel = this.sb
      .channel(`notifications:${uid}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` },
        (p) => this.items.update((l) => [p.new as AppNotification, ...l]))
      .subscribe();
  }

  stop(): void {
    if (this.channel) void this.sb.removeChannel(this.channel);
    this.channel = null;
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
