import { AbstractControl, ValidationErrors } from '@angular/forms';

/** Normalises an Indian mobile number to E.164 (+91XXXXXXXXXX). Returns null if invalid. */
export function toE164India(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  let national: string;
  if (digits.length === 10) national = digits;
  else if (digits.length === 12 && digits.startsWith('91')) national = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) national = digits.slice(1);
  else return null;
  return /^[6-9]\d{9}$/.test(national) ? `+91${national}` : null;
}

export function indianMobileValidator(control: AbstractControl): ValidationErrors | null {
  const v = (control.value ?? '') as string;
  if (!v) return null; // pair with Validators.required
  return toE164India(v) ? null : { indianMobile: true };
}

/** Min 10 chars with upper, lower, digit and symbol. */
export function strongPasswordValidator(control: AbstractControl): ValidationErrors | null {
  const v = (control.value ?? '') as string;
  if (!v) return null;
  const problems: string[] = [];
  if (v.length < 10) problems.push('at least 10 characters');
  if (!/[a-z]/.test(v)) problems.push('a lowercase letter');
  if (!/[A-Z]/.test(v)) problems.push('an uppercase letter');
  if (!/\d/.test(v)) problems.push('a digit');
  if (!/[^A-Za-z0-9]/.test(v)) problems.push('a symbol');
  return problems.length ? { weakPassword: problems } : null;
}

export function passwordsMatchValidator(a: string, b: string) {
  return (group: AbstractControl): ValidationErrors | null => {
    const x = group.get(a)?.value;
    const y = group.get(b)?.value;
    return x && y && x !== y ? { passwordMismatch: true } : null;
  };
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return 'Something went wrong. Please try again.';
}
