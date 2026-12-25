import { Webhook } from 'npm:standardwebhooks@1.0.0';
import { indianMobile, sendOtp } from './index.ts';

const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`);
};
const cfg = { apiKey: 'KEY', senderId: 'MEDDTY', templateId: '1107000000000000001' };

Deno.test('phone normalisation', () => {
  eq(indianMobile('+919876543210'), '9876543210', '+91');
  eq(indianMobile('919876543210'), '9876543210', '91');
  eq(indianMobile('9876543210'), '9876543210', 'plain');
  eq(indianMobile('+14155550123'), null, 'non-Indian');
  eq(indianMobile('1234567890'), null, 'bad first digit');
});

Deno.test('builds the documented DLT request', async () => {
  let seen = '', auth = '';
  await sendOtp(cfg, '+919876543210', '482197', ((u: URL, i: RequestInit) => {
    seen = u.toString(); auth = (i.headers as Record<string, string>).authorization;
    return Promise.resolve(new Response(JSON.stringify({ return: true, request_id: 'x' })));
  }) as unknown as typeof fetch);
  const q = new URL(seen).searchParams;
  eq([q.get('route'), q.get('sender_id'), q.get('message'), q.get('variables_values'), q.get('numbers'), auth], ['dlt', 'MEDDTY', '1107000000000000001', '482197', '9876543210', 'KEY'], 'params');
});

Deno.test('failures throw without leaking details', async () => {
  const f = (res: Response) => (() => Promise.resolve(res)) as unknown as typeof fetch;
  for (const res of [new Response(JSON.stringify({ return: false, status_code: 416, message: 'low balance' })), new Response('{}', { status: 401 })]) {
    let msg = '';
    try { await sendOtp(cfg, '9876543210', '123456', f(res)); } catch (e) { msg = (e as Error).message; }
    eq(msg, 'The SMS could not be sent.', 'generic message');
  }
});

Deno.test('Standard Webhooks signature round trip', () => {
  const secret = btoa('super-secret-key-1234567890');
  const wh = new Webhook(secret);
  const body = JSON.stringify({ user: { phone: '+919876543210' }, sms: { otp: '111111' } });
  const id = 'msg_1', ts = new Date();
  const sig = wh.sign(id, ts, body);
  const ok = wh.verify(body, { 'webhook-id': id, 'webhook-timestamp': String(Math.floor(ts.getTime() / 1000)), 'webhook-signature': sig });
  eq((ok as { sms: { otp: string } }).sms.otp, '111111', 'verifies');
  let bad = false;
  try { wh.verify(body + ' ', { 'webhook-id': id, 'webhook-timestamp': String(Math.floor(ts.getTime() / 1000)), 'webhook-signature': sig }); } catch { bad = true; }
  eq(bad, true, 'tampered body rejected');
});
