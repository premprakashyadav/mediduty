import { Component, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import {
  IonButton,
  IonButtons,
  IonChip,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonMenu,
  IonMenuButton,
  IonSplitPane,
  IonTabBar,
  IonTabButton,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  addCircleOutline,
  calendarOutline,
  cashOutline,
  homeOutline,
  listOutline,
  notificationsOutline,
  peopleOutline,
  personCircleOutline,
  searchOutline,
  walletOutline,
  logOutOutline,
  moonOutline,
  shieldCheckmarkOutline,
  sunnyOutline,
} from 'ionicons/icons';
import { AuthService } from '../core/auth.service';
import { ROLE_HOME, ROLE_LABEL } from '../core/models';
import { NotificationService } from '../core/notifications.service';
import { ThemeService } from '../core/theme.service';

interface NavItem {
  label: string;
  icon: string;
  path: string;
}

@Component({
  selector: 'app-shell',
  standalone: true,
  host: { class: 'ion-page', '[class.sidebar-role]': 'sidebar()' },
  imports: [
    RouterOutlet,
    RouterLink,
    IonSplitPane,
    IonMenu,
    IonMenuButton,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonIcon,
    IonChip,
    IonLabel,
    IonContent,
    IonList,
    IonItem,
    IonFooter,
    IonTabBar,
    IonTabButton,
  ],
  template: `
    <ion-split-pane contentId="main" when="lg" [disabled]="!sidebar()">
      @if (sidebar()) {
        <ion-menu contentId="main" type="overlay">
          <ion-header>
            <ion-toolbar>
              <div class="brand"><img src="assets/logo.svg" alt="" /> MediDuty</div>
            </ion-toolbar>
          </ion-header>
          <ion-content>
            <ion-list lines="none">
              @for (n of nav(); track n.path) {
                <ion-item button detail="false" [routerLink]="n.path" [class.active]="n.path === currentTab()">
                  <ion-icon slot="start" [name]="n.icon"></ion-icon>
                  <ion-label>{{ n.label }}</ion-label>
                </ion-item>
              }
            </ion-list>
          </ion-content>
        </ion-menu>
      }

      <div class="ion-page" id="main">
        <ion-header>
          <ion-toolbar>
            @if (sidebar()) {
              <ion-buttons slot="start"><ion-menu-button></ion-menu-button></ion-buttons>
            }
            <ion-title>
              <span class="brand"><img src="assets/logo.svg" alt="" /> MediDuty</span>
            </ion-title>
            <ion-buttons slot="end">
              <ion-chip class="role-chip" outline="true">{{ roleLabel() }}</ion-chip>
              <ion-button (click)="toggleBell()" aria-label="Notifications" class="bell">
                <ion-icon slot="icon-only" name="notifications-outline"></ion-icon>
                @if (notes.unread() > 0) { <span class="dot">{{ notes.unread() > 9 ? '9+' : notes.unread() }}</span> }
              </ion-button>
              <ion-button (click)="theme.toggle()" [attr.aria-label]="theme.mode() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'">
                <ion-icon slot="icon-only" [name]="theme.mode() === 'dark' ? 'sunny-outline' : 'moon-outline'"></ion-icon>
              </ion-button>
              <ion-button (click)="logout()" aria-label="Sign out">
                <ion-icon slot="icon-only" name="log-out-outline"></ion-icon>
              </ion-button>
            </ion-buttons>
          </ion-toolbar>
        </ion-header>

        @if (bellOpen()) {
          <div class="tray md-card" role="dialog" aria-label="Notifications">
            @for (n of notes.items(); track n.id) {
              <div class="note" [class.unread]="!n.read_at"><strong>{{ n.title }}</strong><div>{{ n.body }}</div></div>
            } @empty { <div class="note">No notifications yet.</div> }
          </div>
        }
        <ion-content>
          <router-outlet></router-outlet>
        </ion-content>

        <ion-footer class="bottom-bar">
          <ion-tab-bar [selectedTab]="currentTab()">
            @for (n of nav(); track n.path) {
              <ion-tab-button [tab]="n.path" [routerLink]="n.path">
                <ion-icon [name]="n.icon"></ion-icon>
                <ion-label>{{ n.label }}</ion-label>
              </ion-tab-button>
            }
          </ion-tab-bar>
        </ion-footer>
      </div>
    </ion-split-pane>
  `,
  styles: [
    `
      .brand {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-weight: 800;
        padding-left: 12px;
      }
      .brand img {
        width: 26px;
        height: 26px;
      }
      .bell { position: relative; }
      .dot { position: absolute; top: 4px; right: 2px; min-width: 16px; height: 16px; border-radius: 8px; background: var(--md-danger);
        color: #fff; font-size: 10px; display: flex; align-items: center; justify-content: center; padding: 0 3px; }
      .tray { position: fixed; top: 56px; right: 8px; width: min(380px, calc(100vw - 16px)); max-height: 60vh; overflow: auto; z-index: 1000; padding: 8px; }
      .note { padding: 8px; border-radius: 8px; font-size: 0.85rem; }
      .note.unread { background: color-mix(in srgb, var(--md-primary) 10%, transparent); }
      .role-chip {
        display: none;
        font-size: 0.75rem;
      }
      ion-menu ion-item.active {
        --background: color-mix(in srgb, var(--md-primary) 14%, transparent);
        --color: var(--md-primary);
        font-weight: 600;
      }
      ion-menu ion-item {
        --border-radius: 10px;
        margin: 4px 8px;
      }
      @media (min-width: 640px) {
        .role-chip {
          display: inline-flex;
        }
      }
      /* Hospital / Admin get the sidebar on large screens, so hide the bottom bar there. */
      @media (min-width: 992px) {
        :host(.sidebar-role) .bottom-bar {
          display: none;
        }
      }
      /* Six tabs do not fit on a phone: scroll horizontally instead of squeezing labels. */
      .bottom-bar ion-tab-bar {
        overflow-x: auto;
        scrollbar-width: none;
      }
      .bottom-bar ion-tab-bar::-webkit-scrollbar {
        display: none;
      }
      .bottom-bar ion-tab-button {
        flex: 0 0 auto;
        min-width: 76px;
      }
      /* Very narrow screens: icon-only tabs keep the bar compact. */
      @media (max-width: 400px) {
        .bottom-bar ion-tab-button ion-label {
          display: none;
        }
      }
    `,
  ],
})
export class ShellComponent implements OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly theme = inject(ThemeService);
  protected readonly notes = inject(NotificationService);
  protected readonly bellOpen = signal(false);

  private readonly startNotes = effect(() => {
    if (this.auth.profile()?.id) untracked(() => void this.notes.start());
  });

  ngOnDestroy(): void {
    this.notes.stop();
  }

  protected async toggleBell(): Promise<void> {
    const open = !this.bellOpen();
    this.bellOpen.set(open);
    if (open) await this.notes.markAllRead();
  }

  constructor() {
    addIcons({ addCircleOutline, cashOutline, listOutline, notificationsOutline, peopleOutline, personCircleOutline, searchOutline, walletOutline, homeOutline, calendarOutline, shieldCheckmarkOutline, moonOutline, sunnyOutline, logOutOutline });
  }

  protected readonly roleLabel = computed(() => {
    const r = this.auth.role();
    return r ? ROLE_LABEL[r] : '';
  });

  /** Hospital HR and Platform Admin work mostly on desktop web, so they get a sidebar there. */
  protected readonly sidebar = computed(() => {
    const r = this.auth.role();
    return r === 'HOSPITAL' || r === 'ADMIN';
  });

  protected readonly nav = computed<NavItem[]>(() => {
    const role = this.auth.role();
    if (!role) return [];
    const home = ROLE_HOME[role];
    const profile: NavItem = { label: 'Profile', icon: 'person-circle-outline', path: '/app/profile' };
    if (role === 'ADMIN') {
      return [
        { label: 'Command Center', icon: 'home-outline', path: home },
        { label: 'Users', icon: 'people-outline', path: '/app/users' },
        { label: 'Credentials', icon: 'shield-checkmark-outline', path: '/app/credentials' },
        { label: 'Finance', icon: 'cash-outline', path: '/app/finance' },
        { label: 'Audit', icon: 'list-outline', path: '/app/audit' },
        profile,
      ];
    }
    if (role === 'HOSPITAL') {
      return [
        { label: 'Dashboard', icon: 'home-outline', path: home },
        { label: 'Post shift', icon: 'add-circle-outline', path: '/app/post-shift' },
        { label: 'Shifts', icon: 'calendar-outline', path: '/app/hospital-shifts' },
        { label: 'Billing', icon: 'wallet-outline', path: '/app/billing' },
        { label: 'KYB', icon: 'shield-checkmark-outline', path: '/app/verification' },
        profile,
      ];
    }
    return [
      { label: 'Home', icon: 'home-outline', path: home },
      { label: 'Open', icon: 'search-outline', path: '/app/open-shifts' },
      { label: 'My shifts', icon: 'calendar-outline', path: '/app/my-shifts' },
      { label: 'Payments', icon: 'wallet-outline', path: '/app/payments' },
      profile,
    ];
  });

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  protected readonly currentTab = computed(() => {
    const u = this.url().split('?')[0];
    return this.nav().find((n) => u === n.path || u.startsWith(n.path + '/'))?.path ?? '';
  });

  protected async logout(): Promise<void> {
    this.notes.stop();
    await this.auth.signOut();
    await this.router.navigateByUrl('/auth/login');
  }
}
