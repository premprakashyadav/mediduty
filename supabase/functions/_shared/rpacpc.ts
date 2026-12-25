/**
 * RPACPC KYC adapter (https://rpacpc.com).
 *
 * WHAT IS CONFIRMED vs NOT. RPACPC's developer portal (docs.rpacpc.com) is not publicly readable, so only these
 * facts were available when this was written, from the public PAN Validation page:
 *   - auth is "Bearer token";
 *   - PAN request body  { requestId, consent, consent_text, user_id };
 *   - PAN response      { status: "SUCCESS", status_code: "200", data: { full_name, is_valid, ... } };
 *   - rate limit 100 requests a minute.
 * Endpoint paths and the request/response shapes of the other checks (doctor, nurse, ANM/GNM, drug licence, GSTIN,
 * Aadhaar) are NOT known to this code, and nothing here guesses them. Instead every check is described in the
 * RPACPC_ENDPOINTS secret (JSON). When RPACPC gives you your sandbox credentials and the API reference, you fill that
 * JSON in — no code change. A check that is not configured fails with a clear "not configured" message.
 *
 * Secrets:
 *   KYC_PROVIDER=rpacpc
 *   RPACPC_BASE_URL         e.g. https://<host given by RPACPC>
 *   RPACPC_TOKEN            the bearer token
 *   RPACPC_EXTRA_HEADERS    optional JSON object of extra headers (e.g. a client-id header, if their docs require one)
 *   RPACPC_ENDPOINTS        JSON, see EndpointConfig and docs in supabase/functions/_shared/rpacpc.example.json
 *
 * Data minimisation (DPDP): a full Aadhaar number is never returned or stored by this adapter; only the last 4 digits.
 */
import { ProviderConfigError } from './kyc-errors.ts';
import type {
  CouncilCheckInput, CouncilCheckResult, CouncilKind, CouncilOutcome, KycProvider,
} from './providers.ts';

export interface EndpointConfig {
  /** Path appended to RPACPC_BASE_URL, e.g. "/v2/pan/validate". */
  path: string;
  method?: 'POST' | 'GET';
  /**
   * Request body. String values may contain {{placeholders}}: requestId, consent, consentText, id, registrationNumber,
   * council, state, year, name, otp, providerRequestId. A value that is exactly "{{year}}" is sent as a number.
   */
  body?: Record<string, unknown>;
  /** Dot path to the field that says the call worked (default "status") and the value it must equal (default "SUCCESS"). */
  okPath?: string;
  okValue?: string;
  /** Optional dot path that must be truthy for the record to count as found/valid (e.g. "data.is_valid"). */
  foundPath?: string;
  /** Dot path to the holder's registered name (e.g. "data.full_name"). */
  namePath?: string;
  /** Dot path to a status string; values in inactiveValues make the outcome INACTIVE (e.g. suspended registration). */
  statusPath?: string;
  inactiveValues?: string[];
  /** Dot path to the provider's own request id (used by the two-step Aadhaar flow). */
  requestIdPath?: string;
  /** HTTP statuses that mean "no such record" rather than an error. Default [404]. */
  notFoundStatus?: number[];
}

export type EndpointName =
  | 'pan' | 'gstin' | 'doctor' | 'nurse' | 'anm_gnm' | 'drug_license' | 'aadhaar_start' | 'aadhaar_verify' | 'digilocker_pull';

const CONSENT_TEXT = 'I consent to fetching my information through RPACPC API.';

export function getPath(obj: unknown, path: string | undefined): unknown {
  if (!path) return undefined;
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export function renderBody(tpl: unknown, vars: Record<string, string | number>): unknown {
  if (typeof tpl === 'string') {
    const whole = /^\{\{(\w+)\}\}$/.exec(tpl);
    if (whole && typeof vars[whole[1]] === 'number') return vars[whole[1]];
    return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ''));
  }
  if (Array.isArray(tpl)) return tpl.map((t) => renderBody(t, vars));
  if (tpl && typeof tpl === 'object') {
    return Object.fromEntries(Object.entries(tpl as Record<string, unknown>).map(([k, v]) => [k, renderBody(v, vars)]));
  }
  return tpl;
}

const TITLES = new Set(['dr', 'mr', 'mrs', 'ms', 'miss', 'smt', 'shri', 'sri', 'late']);
const tokens = (n: string) => n.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((t) => t && !TITLES.has(t));

/** Lenient match: every token of the shorter name must appear in the longer one (handles initials-free reordering). */
export function namesMatch(a: string, b: string): boolean {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return false;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  return short.every((t) => long.includes(t));
}

/** Picks the register to query from the council option the user chose in the app (see councilOptions). */
export function councilKind(role: string, council: string): CouncilKind {
  if (role === 'DOCTOR') return 'DOCTOR';
  if (role === 'PHARMACIST') return 'DRUG_LICENSE';
  return /^(ANM|GNM)\b/i.test(council.trim()) ? 'ANM_GNM' : 'NURSE';
}

export class RpacpcProvider implements KycProvider {
  readonly name = 'rpacpc';

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly endpoints: Partial<Record<EndpointName, EndpointConfig>>,
    private readonly extraHeaders: Record<string, string> = {},
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  static fromEnv(): RpacpcProvider {
    const baseUrl = Deno.env.get('RPACPC_BASE_URL');
    const token = Deno.env.get('RPACPC_TOKEN');
    if (!baseUrl || !token) throw new ProviderConfigError('RPACPC_BASE_URL and RPACPC_TOKEN must be set.');
    const parse = (name: string, fallback: string) => {
      try {
        return JSON.parse(Deno.env.get(name) ?? fallback);
      } catch {
        throw new ProviderConfigError(`${name} is not valid JSON.`);
      }
    };
    return new RpacpcProvider(baseUrl.replace(/\/+$/, ''), token, parse('RPACPC_ENDPOINTS', '{}'), parse('RPACPC_EXTRA_HEADERS', '{}'));
  }

  private cfg(name: EndpointName): EndpointConfig {
    const c = this.endpoints[name];
    if (!c?.path) {
      throw new ProviderConfigError(`The RPACPC "${name}" check is not configured yet. Add it to RPACPC_ENDPOINTS using RPACPC's API reference.`);
    }
    return c;
  }

  /** Calls one configured endpoint. Never logs the request body (it holds identity numbers). */
  private async call(name: EndpointName, vars: Record<string, string | number>) {
    const c = this.cfg(name);
    const requestId = crypto.randomUUID();
    const all = { requestId, consent: 'Y', consentText: CONSENT_TEXT, ...vars };
    const method = c.method ?? 'POST';
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json', Accept: 'application/json', ...this.extraHeaders,
    };
    const res = await this.fetchFn(this.baseUrl + c.path, {
      method, headers, body: method === 'POST' ? JSON.stringify(renderBody(c.body ?? {}, all)) : undefined,
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch { /* non-JSON error page */ }
    const notFound = (c.notFoundStatus ?? [404]).includes(res.status);
    if (!res.ok && !notFound) {
      // 401/403 are our configuration problem, not the user's.
      if (res.status === 401 || res.status === 403) throw new ProviderConfigError('The KYC provider rejected our credentials.');
      throw new Error(`KYC provider error (HTTP ${res.status}).`);
    }
    const okValue = c.okValue ?? 'SUCCESS';
    const ok = !notFound && String(getPath(data, c.okPath ?? 'status') ?? '').toUpperCase() === okValue.toUpperCase();
    const found = ok && (c.foundPath ? Boolean(getPath(data, c.foundPath)) && String(getPath(data, c.foundPath)).toLowerCase() !== 'false' : true);
    return { c, data, ok, found, ref: String(getPath(data, 'requestId') ?? getPath(data, 'request_id') ?? requestId) };
  }

  async councilCheck(i: CouncilCheckInput): Promise<CouncilCheckResult> {
    const kind = councilKind(i.role, i.council);
    const endpoint: EndpointName = ({ DOCTOR: 'doctor', NURSE: 'nurse', ANM_GNM: 'anm_gnm', DRUG_LICENSE: 'drug_license' } as const)[kind];
    const r = await this.call(endpoint, {
      id: i.registrationNumber, registrationNumber: i.registrationNumber, council: i.council,
      state: i.council.replace(/\s*(Medical|Nursing|Pharmacy) Council$/i, ''), year: i.registrationYear ?? '', name: i.fullName,
    });
    const out = (outcome: CouncilOutcome, registeredName?: string): CouncilCheckResult =>
      ({ outcome, providerRef: r.ref, registeredName, details: { kind, provider: 'rpacpc' } });
    if (!r.found) return out('NOT_FOUND');
    const registered = getPath(r.data, r.c.namePath);
    const registeredName = typeof registered === 'string' ? registered : undefined;
    const status = String(getPath(r.data, r.c.statusPath) ?? '').toLowerCase();
    if (status && (r.c.inactiveValues ?? []).some((v) => v.toLowerCase() === status)) return out('INACTIVE', registeredName);
    // The register answered but gave no name to compare: a person must look, we do not auto-approve.
    if (!registeredName) return out('NEEDS_MANUAL_REVIEW');
    return out(namesMatch(registeredName, i.fullName) ? 'VERIFIED' : 'NAME_MISMATCH', registeredName);
  }

  async aadhaarStart(aadhaar: string): Promise<{ requestId: string }> {
    const r = await this.call('aadhaar_start', { id: aadhaar });
    const id = getPath(r.data, r.c.requestIdPath ?? 'data.request_id');
    if (!r.ok || typeof id !== 'string') throw new Error('Could not start Aadhaar verification. Check the number and try again.');
    // The last 4 digits ride along inside our request id so we never need to keep the full number.
    return { requestId: `${aadhaar.slice(-4)}.${id}` };
  }

  async aadhaarVerify(requestId: string, otp: string) {
    const dot = requestId.indexOf('.');
    const last4 = requestId.slice(0, dot), providerRequestId = requestId.slice(dot + 1);
    const r = await this.call('aadhaar_verify', { otp, providerRequestId });
    return { verified: r.found, last4, providerRef: r.ref };
  }

  async panVerify(pan: string, fullName: string) {
    // Defaults follow RPACPC's public PAN page; paths must still come from RPACPC_ENDPOINTS.
    const c = this.endpoints.pan;
    const withDefaults: EndpointConfig = {
      body: { requestId: '{{requestId}}', consent: '{{consent}}', consent_text: '{{consentText}}', user_id: '{{id}}' },
      foundPath: 'data.is_valid', namePath: 'data.full_name', ...c, path: c?.path ?? '',
    };
    const r = await new RpacpcProvider(this.baseUrl, this.token, { pan: withDefaults }, this.extraHeaders, this.fetchFn).call('pan', { id: pan });
    const registered = getPath(r.data, withDefaults.namePath);
    return {
      verified: r.found,
      nameMatch: r.found && typeof registered === 'string' ? namesMatch(registered, fullName) : false,
      providerRef: r.ref,
    };
  }

  async gstinVerify(gstin: string) {
    const r = await this.call('gstin', { id: gstin });
    const name = getPath(r.data, r.c.namePath);
    const status = String(getPath(r.data, r.c.statusPath) ?? '').toLowerCase();
    const inactive = status && (r.c.inactiveValues ?? []).some((v) => v.toLowerCase() === status);
    return { active: r.found && !inactive, legalName: typeof name === 'string' ? name : undefined, providerRef: r.ref };
  }

  async digilockerPull(i: { fullName: string; documentType: string }) {
    const r = await this.call('digilocker_pull', { name: i.fullName, id: i.documentType });
    return { found: r.found, providerRef: r.ref };
  }
}
