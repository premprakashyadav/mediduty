export type UserRole = 'DOCTOR' | 'NURSE' | 'PHARMACIST' | 'WARD_BOY' | 'HOSPITAL' | 'ADMIN';
export type PractitionerRole = 'DOCTOR' | 'NURSE' | 'PHARMACIST' | 'WARD_BOY';
export type AccountStatus = 'ACTIVE' | 'SUSPENDED';
export type VerificationStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED';

export const PRACTITIONER_ROLES: PractitionerRole[] = ['DOCTOR', 'NURSE', 'PHARMACIST', 'WARD_BOY'];

export const ROLE_LABEL: Record<UserRole, string> = {
  DOCTOR: 'Doctor',
  NURSE: 'Nurse',
  PHARMACIST: 'Pharmacist',
  WARD_BOY: 'Ward Boy / GDA',
  HOSPITAL: 'Hospital HR & Reception',
  ADMIN: 'Platform Admin',
};

export const ROLE_HOME: Record<UserRole, string> = {
  DOCTOR: '/app/doctor',
  NURSE: '/app/nurse',
  PHARMACIST: '/app/pharmacist',
  WARD_BOY: '/app/ward-boy',
  HOSPITAL: '/app/hospital',
  ADMIN: '/app/admin',
};

export interface Profile {
  id: string;
  role: UserRole;
  full_name: string;
  email: string | null;
  phone: string | null;
  account_status: AccountStatus;
  suspension_reason: string | null;
  suspended_at: string | null;
  /** null while SUSPENDED means a permanent blacklist. */
  suspended_until: string | null;
  verification_status: VerificationStatus;
  reliability_score: number;
  city: string | null;
  address: string | null;
  availability_radius_km: number | null;
  specialties: string[];
  created_at: string;
}

/**
 * Mirrors public.account_is_active() in the database: a timed suspension that has
 * expired no longer blocks the user even before the cleanup job flips the flag.
 */
export function isSuspendedNow(p: Pick<Profile, 'account_status' | 'suspended_until'>, now = Date.now()): boolean {
  if (p.account_status !== 'SUSPENDED') return false;
  if (p.suspended_until === null) return true;
  return new Date(p.suspended_until).getTime() > now;
}

// ----------------------------- payments & shifts -----------------------------

export type PractitionerPaymentStatus =
  | 'ESCROW_FUNDED'
  | 'PENDING_CHECKOUT'
  | 'PROCESSING_PAYOUT'
  | 'PAID_SAME_DAY'
  | 'ON_HOLD_DISPUTE';

export type HospitalPaymentStatus = 'UNPAID_DRAFT' | 'ESCROW_LOCKED' | 'RELEASED_TO_STAFF' | 'REFUNDED_CANCELLED';

export type ShiftStatus = 'OPEN' | 'CONFIRMED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';

/*
 * One row type per audience. They are deliberately separate types (not one shared
 * Shift with optional money fields) so the compiler stops a template from rendering
 * a field that the audience must never see. The matching database views
 * (v_practitioner_shifts / v_hospital_shifts) do not select those columns either.
 */
interface ShiftBase {
  id: string;
  role_required: PractitionerRole;
  specialty: string | null;
  starts_at: string;
  ends_at: string;
  status: ShiftStatus;
  checkin_at: string | null;
  checkout_at: string | null;
}

export interface PractitionerShift extends ShiftBase {
  hospital_name: string;
  hospital_city: string | null;
  /** Only present while CONFIRMED / IN_PROGRESS. The practitioner shows it to reception at checkout. */
  arrival_code: string | null;
  practitioner_net_payout: number;
  /** Statutory withholding only (0 unless the platform has TDS configured). Never a commission figure. */
  tds_withheld: number;
  practitioner_payment_status: PractitionerPaymentStatus | null;
  utr: string | null;
  paid_at: string | null;
  dispute_reason: string | null;
  rating_given: number | null;
  rating_received: number | null;
}

export interface HospitalShift extends ShiftBase {
  notes: string | null;
  practitioner_name: string | null;
  practitioner_score: number | null;
  hospital_billed_amount: number;
  hospital_payment_status: HospitalPaymentStatus | null;
  dispute_reason: string | null;
  rating_given: number | null;
  rating_received: number | null;
}

export interface OpenShift {
  id: string;
  hospital_name: string;
  hospital_city: string | null;
  role_required: PractitionerRole;
  specialty: string | null;
  notes: string | null;
  starts_at: string;
  ends_at: string;
  practitioner_net_payout: number;
}

export interface AdminShift extends ShiftBase {
  hospital_id: string;
  practitioner_id: string | null;
  failure_reason: string | null;
  retry_count: number | null;
  payout_amount: number | null;
  payout_provider_ref: string | null;
  dispute_reason: string | null;
  disputed_at: string | null;
  hospital_name: string;
  practitioner_name: string | null;
  hospital_billed_amount: number;
  practitioner_net_payout: number;
  gst_on_margin: number;
  tds_194j_deducted: number;
  net_platform_revenue: number;
  practitioner_payment_status: PractitionerPaymentStatus | null;
  hospital_payment_status: HospitalPaymentStatus | null;
  utr: string | null;
  payout_failed: boolean;
}

export type ShiftView =
  | ({ kind: 'practitioner' } & PractitionerShift)
  | ({ kind: 'hospital' } & HospitalShift)
  | ({ kind: 'admin' } & AdminShift);

// ------------------------------- credentials -------------------------------

export type CredentialKind =
  | 'COUNCIL_REGISTRATION'
  | 'DEGREE'
  | 'AADHAAR'
  | 'PAN'
  | 'SELFIE'
  | 'POLICE_CLEARANCE'
  | 'GDA_BLS'
  | 'EMERGENCY_CONTACT'
  | 'ESTABLISHMENT_LICENSE'
  | 'GSTIN'
  | 'SIGNATORY_LETTER';

export type CredentialStatus = 'SUBMITTED' | 'VERIFIED' | 'NEEDS_MANUAL_REVIEW' | 'REJECTED' | 'EXPIRED';

export interface Credential {
  id: string;
  user_id: string;
  kind: CredentialKind;
  status: CredentialStatus;
  identifier: string | null;
  issuing_body: string | null;
  registration_year: number | null;
  expiry_date: string | null;
  file_path: string | null;
  review_note: string | null;
  created_at: string;
}

// ------------------------------- wallet, payouts, notifications -------------------------------

export interface WalletTx {
  id: number;
  shift_id: string | null;
  kind: 'TOPUP' | 'ESCROW_LOCK' | 'REFUND';
  amount: number;
  balance_after: number;
  created_at: string;
}

export interface PayoutAccount {
  method: 'UPI' | 'BANK';
  display_label: string;
  verified: boolean;
  updated_at: string;
}

export interface AppNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  shift_id: string | null;
  read_at: string | null;
  created_at: string;
}

export interface ReliabilityBreakdown {
  avg_rating: number | null;
  ratings_count: number;
  completed: number;
  no_shows: number;
  late_withdrawals: number;
}

// ------------------------------------- admin -------------------------------------

export interface AdminUserRow {
  id: string;
  role: UserRole;
  full_name: string;
  email: string | null;
  phone: string | null;
  account_status: AccountStatus;
  suspension_reason: string | null;
  suspended_at: string | null;
  suspended_until: string | null;
  verification_status: VerificationStatus;
  reliability_score: number;
  created_at: string;
  total_count: number;
}

export interface AuditEntry {
  id: number;
  created_at: string;
  action: string;
  details: Record<string, unknown>;
  actor_id: string | null;
  actor_name: string | null;
  target_id: string | null;
  target_name: string | null;
}

export interface CredentialQueueItem {
  id: string;
  user_id: string;
  full_name: string;
  role: UserRole;
  kind: CredentialKind;
  status: CredentialStatus;
  identifier: string | null;
  issuing_body: string | null;
  registration_year: number | null;
  file_path: string | null;
  review_note: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export type SuspensionDuration = '7_DAYS' | '30_DAYS' | 'PERMANENT';
