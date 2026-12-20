import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { ROLE_HOME, UserRole } from './models';

/** Requires a signed-in user with a profile row. */
export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  if (!auth.session()) {
    return router.createUrlTree(['/auth/login'], { queryParams: { returnUrl: state.url } });
  }
  if (!auth.profile()) {
    // Authenticated but no profile row (e.g. an admin that was never provisioned): do not let them in.
    await auth.signOut();
    return router.createUrlTree(['/auth/login'], { queryParams: { error: 'no-profile' } });
  }
  return true;
};

/**
 * Blocks everything under /app for suspended accounts and sends them to the suspension screen.
 * (The database enforces the same rule via RLS, so this is UX — not the only line of defence.)
 */
export const accountStatusGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  return auth.suspended() ? router.createUrlTree(['/account-suspended']) : true;
};

/** The suspension screen itself is only for suspended accounts. */
export const suspendedOnlyGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  const role = auth.role();
  return auth.suspended() ? true : router.createUrlTree([role ? ROLE_HOME[role] : '/auth/login']);
};

/** `data: { roles: [...] }` — redirects to the user's own home when the role does not match. */
export const roleGuard: CanActivateFn = async (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  const allowed = (route.data['roles'] ?? []) as UserRole[];
  const role = auth.role();
  if (role && allowed.includes(role)) return true;
  return router.createUrlTree([role ? ROLE_HOME[role] : '/auth/login']);
};

/** Shift features need completed credentialing (admins are exempt). Others go to the verification checklist. */
export const verifiedGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  const p = auth.profile();
  if (p && (p.role === 'ADMIN' || p.verification_status === 'VERIFIED')) return true;
  return router.createUrlTree(['/app/verification']);
};

/** Redirects /app to the role's home. */
export const homeRedirectGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  const role = auth.role();
  return router.createUrlTree([role ? ROLE_HOME[role] : '/auth/login']);
};

/** Reset-password page requires a recovery session. */
export const recoveryGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  return auth.session() && auth.recoveryMode() ? true : router.createUrlTree(['/auth/forgot-password']);
};
