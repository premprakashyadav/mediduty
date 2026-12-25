/**
 * KYC / KYB provider adapter.
 *
 * `verify-credential` talks only to this interface. To go live, implement it for your provider
 * (Decentro, Surepass, DigiLocker partner, …) in a new file, return it from getProviders(), and set
 * KYC_PROVIDER=<name> in the function's secrets. Provider API keys must stay in Edge Function secrets —
 * never in the Angular app.
 *
 * Data-minimisation rules every adapter must follow (DPDP Act 2023):
 *   - never return or persist a full Aadhaar number — only the last 4 digits;
 *   - never return a full PAN to the client — only a masked value;
 *   - keep `providerRef` so an auditor can trace the check at the provider.
 */

export type CouncilRole = 'DOCTOR' | 'NURSE' | 'PHARMACIST';

/** Which register to query. Derived from the council the user picked (see councilKind in rpacpc.ts). */
export type CouncilKind = 'DOCTOR' | 'NURSE' | 'ANM_GNM' | 'DRUG_LICENSE';

export interface CouncilCheckInput {
  role: CouncilRole;
  council: string;
  registrationNumber: string;
  registrationYear?: number;
  fullName: string;
}

export type CouncilOutcome = 'VERIFIED' | 'NOT_FOUND' | 'NAME_MISMATCH' | 'INACTIVE' | 'NEEDS_MANUAL_REVIEW';

export interface CouncilCheckResult {
  outcome: CouncilOutcome;
  providerRef: string;
  registeredName?: string;
  details?: Record<string, unknown>;
}

export interface KycProvider {
  readonly name: string;
  /** NMC / State Medical Council, NRTS Nurse API / State Nursing Council, State Pharmacy Council. */
  councilCheck(input: CouncilCheckInput): Promise<CouncilCheckResult>;
  aadhaarStart(aadhaar: string): Promise<{ requestId: string }>;
  aadhaarVerify(requestId: string, otp: string): Promise<{ verified: boolean; last4: string; providerRef: string }>;
  panVerify(pan: string, fullName: string): Promise<{ verified: boolean; nameMatch: boolean; providerRef: string }>;
  gstinVerify(gstin: string): Promise<{ active: boolean; legalName?: string; providerRef: string }>;
  /** DigiLocker Pull API for degree / pharmacy certificates. Result always goes to admin approval. */
  digilockerPull(input: { fullName: string; documentType: string }): Promise<{ found: boolean; providerRef: string }>;
}

import { ProviderConfigError } from './kyc-errors.ts';
import { RpacpcProvider } from './rpacpc.ts';
export { ProviderConfigError };

// ------------------------------------------------------------------ mock
// Deterministic fake used for local development and demos ONLY. It is refused unless explicitly enabled,
// so a production deployment that forgets to configure a real provider fails loudly instead of "verifying" anyone.
//
//   registration number ending 0000  -> NOT_FOUND
//   registration number starting PG  -> NEEDS_MANUAL_REVIEW  (PG degree not yet synced to the register)
//   anything else                    -> VERIFIED
//   Aadhaar OTP                      -> 123456
//   PAN / GSTIN                      -> valid unless they end in 0 / Z0 respectively
const mockProvider: KycProvider = {
  name: 'mock',
  async councilCheck(i) {
    const ref = `mock-council-${crypto.randomUUID()}`;
    if (i.registrationNumber.endsWith('0000')) return { outcome: 'NOT_FOUND', providerRef: ref };
    if (i.registrationNumber.toUpperCase().startsWith('PG')) return { outcome: 'NEEDS_MANUAL_REVIEW', providerRef: ref };
    return { outcome: 'VERIFIED', providerRef: ref, registeredName: i.fullName };
  },
  async aadhaarStart(aadhaar) {
    return { requestId: `mock-${aadhaar.slice(-4)}-${crypto.randomUUID()}` };
  },
  async aadhaarVerify(requestId, otp) {
    const last4 = requestId.split('-')[1] ?? '0000';
    return { verified: otp === '123456', last4, providerRef: requestId };
  },
  async panVerify(pan) {
    return { verified: !pan.endsWith('0'), nameMatch: true, providerRef: `mock-pan-${crypto.randomUUID()}` };
  },
  async gstinVerify(gstin) {
    return { active: !gstin.endsWith('Z0'), legalName: 'MOCK HOSPITAL PVT LTD', providerRef: `mock-gst-${crypto.randomUUID()}` };
  },
  async digilockerPull() {
    return { found: true, providerRef: `mock-dl-${crypto.randomUUID()}` };
  },
};

export function getProviders(): KycProvider {
  const name = Deno.env.get('KYC_PROVIDER');
  if (name === 'mock') {
    if (Deno.env.get('ALLOW_MOCK_KYC') !== 'true') {
      throw new ProviderConfigError('The mock KYC provider is disabled. Set ALLOW_MOCK_KYC=true (development only).');
    }
    return mockProvider;
  }
  if (name === 'rpacpc') return RpacpcProvider.fromEnv();
  // Add other adapters here, e.g.  if (name === 'surepass') return new SurepassProvider(...);
  throw new ProviderConfigError(
    `KYC provider "${name ?? ''}" is not configured. Implement a KycProvider in _shared/providers.ts and set KYC_PROVIDER.`,
  );
}
