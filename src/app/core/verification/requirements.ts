import { CredentialKind, UserRole } from '../models';

export type InputKind = 'FILE' | 'COUNCIL' | 'PAN' | 'GSTIN' | 'AADHAAR' | 'SELFIE' | 'EMERGENCY';

export interface Requirement {
  kind: CredentialKind;
  label: string;
  hint: string;
  input: InputKind;
  optional?: boolean;
}

/**
 * What each role must submit. Keep in sync with public.required_credentials() in the database —
 * the database is the source of truth for when a profile becomes VERIFIED.
 */
export const REQUIREMENTS: Record<Exclude<UserRole, 'ADMIN'>, Requirement[]> = {
  DOCTOR: [
    { kind: 'COUNCIL_REGISTRATION', label: 'Medical council registration', hint: 'NMC / State Medical Council number and year — checked against the register.', input: 'COUNCIL' },
    { kind: 'DEGREE', label: 'MBBS / PG degree', hint: 'Upload your degree certificate. PG degrees not yet on the register go to manual review.', input: 'FILE' },
    { kind: 'AADHAAR', label: 'Aadhaar OTP verification', hint: 'Verified by OTP to your Aadhaar-linked mobile. We never store your Aadhaar number.', input: 'AADHAAR' },
    { kind: 'PAN', label: 'PAN', hint: 'Needed for tax compliance on payouts.', input: 'PAN' },
    { kind: 'SELFIE', label: 'Live selfie', hint: 'A clear, front-facing photo taken now.', input: 'SELFIE' },
  ],
  NURSE: [
    { kind: 'COUNCIL_REGISTRATION', label: 'Nurse registration', hint: 'Nurse Unique ID (NUID) or State Nursing Council number.', input: 'COUNCIL' },
    { kind: 'DEGREE', label: 'GNM / B.Sc Nursing degree', hint: 'Upload your nursing diploma or degree certificate.', input: 'FILE' },
    { kind: 'AADHAAR', label: 'Aadhaar OTP verification', hint: 'Verified by OTP to your Aadhaar-linked mobile. We never store your Aadhaar number.', input: 'AADHAAR' },
    { kind: 'PAN', label: 'PAN', hint: 'Needed for tax compliance on payouts.', input: 'PAN' },
  ],
  PHARMACIST: [
    { kind: 'COUNCIL_REGISTRATION', label: 'State Pharmacy Council registration', hint: 'Council registration number and year, or choose Drug Licence and enter the licence number.', input: 'COUNCIL' },
    { kind: 'DEGREE', label: 'D.Pharm / B.Pharm / Pharm.D certificate', hint: 'Upload the certificate. Pharmacy certificates go to admin approval.', input: 'FILE' },
    { kind: 'AADHAAR', label: 'Aadhaar OTP verification', hint: 'Verified by OTP to your Aadhaar-linked mobile. We never store your Aadhaar number.', input: 'AADHAAR' },
    { kind: 'PAN', label: 'PAN', hint: 'Needed for tax compliance on payouts.', input: 'PAN' },
  ],
  WARD_BOY: [
    { kind: 'AADHAAR', label: 'Aadhaar OTP verification', hint: 'Verified by OTP to your Aadhaar-linked mobile. We never store your Aadhaar number.', input: 'AADHAAR' },
    { kind: 'PAN', label: 'PAN', hint: 'Needed for tax compliance on payouts.', input: 'PAN' },
    { kind: 'POLICE_CLEARANCE', label: 'Police Clearance Certificate (PCC)', hint: 'Upload a recent PCC.', input: 'FILE' },
    { kind: 'EMERGENCY_CONTACT', label: 'Emergency contact', hint: 'Someone we can reach if something happens on shift.', input: 'EMERGENCY' },
    { kind: 'GDA_BLS', label: 'GDA / BLS certificate', hint: 'Optional, but improves your matching.', input: 'FILE', optional: true },
  ],
  HOSPITAL: [
    { kind: 'ESTABLISHMENT_LICENSE', label: 'Clinical Establishments Act / Nursing Home registration', hint: 'Upload your registration certificate.', input: 'FILE' },
    { kind: 'GSTIN', label: 'GSTIN', hint: 'Checked against the GST registry.', input: 'GSTIN' },
    { kind: 'PAN', label: 'Hospital PAN', hint: 'PAN of the registered entity.', input: 'PAN' },
    { kind: 'SIGNATORY_LETTER', label: 'Authorized signatory letter', hint: 'On letterhead, naming the person who may book and pay for staff.', input: 'FILE' },
  ],
};

export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
  'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana',
  'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Delhi', 'Jammu & Kashmir', 'Ladakh',
  'Puducherry', 'Chandigarh',
];

/** Council options for the "State Council" selector, per role. */
export function councilOptions(role: UserRole): string[] {
  switch (role) {
    case 'DOCTOR':
      return ['National Medical Commission (NMC) – Indian Medical Register', ...INDIAN_STATES.map((s) => `${s} Medical Council`)];
    case 'NURSE':
      return ['Nurse Unique ID (NUID) – NRTS', 'ANM – Auxiliary Nurse Midwife', 'GNM – General Nursing & Midwifery', ...INDIAN_STATES.map((s) => `${s} Nursing Council`)];
    case 'PHARMACIST':
      return [...INDIAN_STATES.map((s) => `${s} Pharmacy Council`), 'Drug Licence (pharmacist details)'];
    default:
      return [];
  }
}
