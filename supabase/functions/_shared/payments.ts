/**
 * Payment provider adapters: payouts to practitioners (RazorpayX shape) and wallet top-ups from hospitals
 * (Razorpay Payments shape). The Edge Functions talk only to these interfaces.
 *
 * Selection:  PAYMENT_PROVIDER=razorpay | mock
 *   - mock is refused unless ALLOW_MOCK_PAYMENTS=true (development only) and "settles" instantly with a fake UTR.
 *   - razorpay needs RAZORPAYX_KEY_ID, RAZORPAYX_KEY_SECRET, RAZORPAYX_ACCOUNT_NUMBER (payouts) and
 *     RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET (top-ups).
 *
 * IMPORTANT: the Razorpay adapter below follows Razorpay's public REST docs as I know them but has NOT been run
 * against a live or test account. Exercise it in Razorpay test mode — endpoints, status names and the idempotency
 * header in particular — before any real money moves. To use Cashfree instead, implement the same two interfaces.
 */

export class PaymentConfigError extends Error {}
/** The provider definitively refused the request (4xx). Safe to mark the payout failed and let an admin retry. */
export class ProviderRejectedError extends Error {}

// ------------------------------------------------------------------ payouts
export type PayoutMethod = 'UPI' | 'BANK';

export interface FundAccountInput {
  userId: string;
  name: string;
  method: PayoutMethod;
  upi?: string;
  bank?: { holderName: string; ifsc: string; accountNumber: string };
}
export interface FundAccountResult {
  fundAccountId: string;
  /** Safe to show/store, e.g. "UPI • ab***@okhdfc" or "Bank • ••••1234 (HDFC0001234)". Never the full number. */
  label: string;
}

export interface PayoutInput {
  shiftId: string;
  fundAccountId: string;
  amountInr: number;
  method: PayoutMethod;
  /** Constant for the same logical payout, so a retry after a timeout can never pay twice. */
  idempotencyKey: string;
}
export interface PayoutResult {
  providerRef: string;
  status: 'PROCESSED' | 'PENDING' | 'FAILED';
  utr?: string;
  failureReason?: string;
}

export interface PayoutProvider {
  readonly name: string;
  createFundAccount(input: FundAccountInput): Promise<FundAccountResult>;
  createPayout(input: PayoutInput): Promise<PayoutResult>;
}

// ------------------------------------------------------------------ wallet top-up gateway
export interface OrderInput {
  hospitalId: string;
  amountInr: number;
  receipt: string;
}
export type OrderResult =
  | { mode: 'mock'; orderId: string }
  | { mode: 'razorpay'; orderId: string; keyId: string; amountPaise: number };

export interface GatewayProvider {
  readonly name: string;
  createOrder(input: OrderInput): Promise<OrderResult>;
}

// ------------------------------------------------------------------ helpers
export function maskUpi(upi: string): string {
  const [user, handle] = upi.split('@');
  return `UPI • ${user.slice(0, 2)}***@${handle}`;
}
const paise = (inr: number) => Math.round(inr * 100);

// ------------------------------------------------------------------ mock (development only)
const mockPayouts: PayoutProvider = {
  name: 'mock',
  async createFundAccount(i) {
    const label = i.method === 'UPI' ? maskUpi(i.upi!) : `Bank • ••••${i.bank!.accountNumber.slice(-4)} (${i.bank!.ifsc})`;
    return { fundAccountId: `mock_fa_${crypto.randomUUID()}`, label };
  },
  async createPayout(i) {
    return { providerRef: `mock_pout_${i.idempotencyKey}`, status: 'PROCESSED', utr: `MOCKUTR${Date.now()}` };
  },
};
const mockGateway: GatewayProvider = {
  name: 'mock',
  async createOrder() {
    return { mode: 'mock', orderId: `mock_order_${crypto.randomUUID()}` };
  },
};

// ------------------------------------------------------------------ Razorpay / RazorpayX
function basicAuth(id: string, secret: string): string {
  return 'Basic ' + btoa(`${id}:${secret}`);
}

async function rzpFetch(path: string, auth: string, body: unknown, extraHeaders: Record<string, string> = {}): Promise<Record<string, any>> {
  let res: Response;
  try {
    res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: auth, ...extraHeaders },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new Error(`Network error talking to Razorpay: ${e instanceof Error ? e.message : e}`); // outcome unknown
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (res.ok) return json;
  const message = json?.error?.description ?? `Razorpay error ${res.status}`;
  if (res.status >= 400 && res.status < 500) throw new ProviderRejectedError(message);
  throw new Error(message); // 5xx: outcome unknown
}

function razorpayPayouts(): PayoutProvider {
  const keyId = Deno.env.get('RAZORPAYX_KEY_ID');
  const secret = Deno.env.get('RAZORPAYX_KEY_SECRET');
  const account = Deno.env.get('RAZORPAYX_ACCOUNT_NUMBER');
  if (!keyId || !secret || !account) throw new PaymentConfigError('RazorpayX credentials are not configured.');
  const auth = basicAuth(keyId, secret);

  return {
    name: 'razorpayx',
    async createFundAccount(i) {
      const contact = await rzpFetch('/contacts', auth, { name: i.name, type: 'vendor', reference_id: i.userId });
      const body =
        i.method === 'UPI'
          ? { contact_id: contact.id, account_type: 'vpa', vpa: { address: i.upi } }
          : {
              contact_id: contact.id,
              account_type: 'bank_account',
              bank_account: { name: i.bank!.holderName, ifsc: i.bank!.ifsc, account_number: i.bank!.accountNumber },
            };
      const fa = await rzpFetch('/fund_accounts', auth, body);
      const label = i.method === 'UPI' ? maskUpi(i.upi!) : `Bank • ••••${i.bank!.accountNumber.slice(-4)} (${i.bank!.ifsc})`;
      return { fundAccountId: fa.id as string, label };
    },
    async createPayout(i) {
      const p = await rzpFetch(
        '/payouts',
        auth,
        {
          account_number: account,
          fund_account_id: i.fundAccountId,
          amount: paise(i.amountInr),
          currency: 'INR',
          mode: i.method === 'UPI' ? 'UPI' : 'IMPS',
          purpose: 'payout',
          queue_if_low_balance: true,
          reference_id: i.shiftId, // the webhook uses this to find the shift
          narration: 'MediDuty shift payout',
        },
        { 'X-Payout-Idempotency': i.idempotencyKey },
      );
      const status = String(p.status ?? '');
      if (status === 'processed') return { providerRef: p.id, status: 'PROCESSED', utr: p.utr ?? undefined };
      if (['rejected', 'cancelled', 'failed', 'reversed'].includes(status)) {
        return { providerRef: p.id, status: 'FAILED', failureReason: p.failure_reason ?? p.status_details?.description ?? status };
      }
      return { providerRef: p.id, status: 'PENDING' }; // queued / pending / processing — the webhook settles it
    },
  };
}

function razorpayGateway(): GatewayProvider {
  const keyId = Deno.env.get('RAZORPAY_KEY_ID');
  const secret = Deno.env.get('RAZORPAY_KEY_SECRET');
  if (!keyId || !secret) throw new PaymentConfigError('Razorpay credentials are not configured.');
  const auth = basicAuth(keyId, secret);
  return {
    name: 'razorpay',
    async createOrder(i) {
      const amountPaise = paise(i.amountInr);
      const o = await rzpFetch('/orders', auth, {
        amount: amountPaise,
        currency: 'INR',
        receipt: i.receipt,
        notes: { hospital_id: i.hospitalId }, // the webhook reads this to credit the right wallet
      });
      return { mode: 'razorpay', orderId: o.id as string, keyId, amountPaise };
    },
  };
}

// ------------------------------------------------------------------ factories
function providerName(): string | undefined {
  return Deno.env.get('PAYMENT_PROVIDER');
}
function mockAllowed(): void {
  if (Deno.env.get('ALLOW_MOCK_PAYMENTS') !== 'true') {
    throw new PaymentConfigError('The mock payment provider is disabled. Set ALLOW_MOCK_PAYMENTS=true (development only).');
  }
}

export function getPayoutProvider(): PayoutProvider {
  const n = providerName();
  if (n === 'mock') { mockAllowed(); return mockPayouts; }
  if (n === 'razorpay') return razorpayPayouts();
  throw new PaymentConfigError(`PAYMENT_PROVIDER "${n ?? ''}" is not configured (use "razorpay", or "mock" for development).`);
}

export function getGatewayProvider(): GatewayProvider {
  const n = providerName();
  if (n === 'mock') { mockAllowed(); return mockGateway; }
  if (n === 'razorpay') return razorpayGateway();
  throw new PaymentConfigError(`PAYMENT_PROVIDER "${n ?? ''}" is not configured (use "razorpay", or "mock" for development).`);
}
