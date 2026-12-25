import { Routes } from '@angular/router';
import {
  accountStatusGuard,
  authGuard,
  homeRedirectGuard,
  recoveryGuard,
  roleGuard,
  suspendedOnlyGuard,
  verifiedGuard,
} from './core/guards';
import { PRACTITIONER_ROLES, UserRole } from './core/models';

const ALL_ROLES: UserRole[] = [...PRACTITIONER_ROLES, 'HOSPITAL', 'ADMIN'];
const NON_ADMIN: UserRole[] = [...PRACTITIONER_ROLES, 'HOSPITAL'];

const practitionerHome = () =>
  import('./features/home/practitioner-home.page').then((m) => m.PractitionerHomePage);

export const routes: Routes = [
  { path: '', pathMatch: 'full', loadComponent: () => import('./features/public/home.page').then((m) => m.HomePublicPage) },
  { path: 'about', loadComponent: () => import('./features/public/info.pages').then((m) => m.AboutPage) },
  { path: 'what-we-offer', loadComponent: () => import('./features/public/info.pages').then((m) => m.OfferPage) },
  { path: 'how-it-works', loadComponent: () => import('./features/public/info.pages').then((m) => m.HowItWorksPage) },
  { path: 'privacy', loadComponent: () => import('./features/public/legal.pages').then((m) => m.PrivacyPage) },
  { path: 'terms', loadComponent: () => import('./features/public/legal.pages').then((m) => m.TermsPage) },

  {
    path: 'auth',
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'login' },
      { path: 'login', loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage) },
      { path: 'register', loadComponent: () => import('./features/auth/register.page').then((m) => m.RegisterPage) },
      {
        path: 'forgot-password',
        loadComponent: () => import('./features/auth/forgot-password.page').then((m) => m.ForgotPasswordPage),
      },
      {
        path: 'reset-password',
        canActivate: [recoveryGuard],
        loadComponent: () => import('./features/auth/reset-password.page').then((m) => m.ResetPasswordPage),
      },
    ],
  },

  {
    path: 'account-suspended',
    canActivate: [authGuard, suspendedOnlyGuard],
    loadComponent: () => import('./features/auth/suspended.page').then((m) => m.SuspendedPage),
  },

  {
    path: 'app',
    canActivate: [authGuard, accountStatusGuard],
    loadComponent: () => import('./layout/shell.component').then((m) => m.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', canActivate: [homeRedirectGuard], children: [] },

      // ---- one dedicated home per role ----
      { path: 'doctor', canActivate: [roleGuard], data: { roles: ['DOCTOR'] }, loadComponent: practitionerHome },
      { path: 'nurse', canActivate: [roleGuard], data: { roles: ['NURSE'] }, loadComponent: practitionerHome },
      { path: 'pharmacist', canActivate: [roleGuard], data: { roles: ['PHARMACIST'] }, loadComponent: practitionerHome },
      { path: 'ward-boy', canActivate: [roleGuard], data: { roles: ['WARD_BOY'] }, loadComponent: practitionerHome },
      {
        path: 'hospital',
        canActivate: [roleGuard],
        data: { roles: ['HOSPITAL'] },
        loadComponent: () => import('./features/home/hospital-home.page').then((m) => m.HospitalHomePage),
      },
      {
        path: 'admin',
        canActivate: [roleGuard],
        data: { roles: ['ADMIN'] },
        loadComponent: () => import('./features/home/admin-home.page').then((m) => m.AdminHomePage),
      },


      // ---- operations ----
      { path: 'open-shifts', canActivate: [roleGuard, verifiedGuard], data: { roles: PRACTITIONER_ROLES },
        loadComponent: () => import('./features/practitioner/open-shifts.page').then((m) => m.OpenShiftsPage) },
      { path: 'my-shifts', canActivate: [roleGuard], data: { roles: PRACTITIONER_ROLES },
        loadComponent: () => import('./features/practitioner/my-shifts.page').then((m) => m.MyShiftsPage) },
      { path: 'payments', canActivate: [roleGuard], data: { roles: PRACTITIONER_ROLES },
        loadComponent: () => import('./features/practitioner/wallet.page').then((m) => m.PractitionerWalletPage) },

      { path: 'post-shift', canActivate: [roleGuard, verifiedGuard], data: { roles: ['HOSPITAL'] },
        loadComponent: () => import('./features/hospital/post-shift.page').then((m) => m.PostShiftPage) },
      { path: 'hospital-shifts', canActivate: [roleGuard], data: { roles: ['HOSPITAL'] },
        loadComponent: () => import('./features/hospital/hospital-shifts.page').then((m) => m.HospitalShiftsPage) },
      { path: 'billing', canActivate: [roleGuard], data: { roles: ['HOSPITAL'] },
        loadComponent: () => import('./features/hospital/billing.page').then((m) => m.BillingPage) },

      { path: 'users', canActivate: [roleGuard], data: { roles: ['ADMIN'] },
        loadComponent: () => import('./features/admin/users.page').then((m) => m.AdminUsersPage) },
      { path: 'credentials', canActivate: [roleGuard], data: { roles: ['ADMIN'] },
        loadComponent: () => import('./features/admin/credentials.page').then((m) => m.AdminCredentialsPage) },
      { path: 'finance', canActivate: [roleGuard], data: { roles: ['ADMIN'] },
        loadComponent: () => import('./features/admin/finance.page').then((m) => m.AdminFinancePage) },
      { path: 'audit', canActivate: [roleGuard], data: { roles: ['ADMIN'] },
        loadComponent: () => import('./features/admin/audit.page').then((m) => m.AdminAuditPage) },

      { path: 'profile', canActivate: [roleGuard], data: { roles: ALL_ROLES },
        loadComponent: () => import('./features/profile/profile.page').then((m) => m.ProfilePage) },

      // ---- shared feature pages ----
      {
        path: 'shifts',
        canActivate: [roleGuard, verifiedGuard],
        data: { roles: ALL_ROLES },
        loadComponent: () => import('./features/shifts/shifts.page').then((m) => m.ShiftsPage),
      },
      {
        path: 'verification',
        canActivate: [roleGuard],
        data: { roles: NON_ADMIN },
        loadComponent: () => import('./features/verification/verification.page').then((m) => m.VerificationPage),
      },
    ],
  },

  { path: '**', redirectTo: 'app' },
];
