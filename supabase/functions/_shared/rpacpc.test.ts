import { RpacpcProvider, councilKind, getPath, namesMatch, renderBody, type EndpointConfig } from './rpacpc.ts';
import { ProviderConfigError } from './kyc-errors.ts';

const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`);
};
const mk = (eps: Record<string, EndpointConfig>, reply: (url: string, init: RequestInit) => Response) =>
  new RpacpcProvider('https://api.test', 'tok', eps, { 'x-client': 'c1' }, ((u: string, i: RequestInit) => Promise.resolve(reply(u, i))) as typeof fetch);
const j = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });

Deno.test('helpers', () => {
  eq(getPath({ a: { b: 3 } }, 'a.b'), 3, 'getPath');
  eq(renderBody({ y: '{{year}}', s: 'a-{{id}}' }, { year: 2016, id: 'X' }), { y: 2016, s: 'a-X' }, 'renderBody');
  eq(namesMatch('DR. AARAV MEHTA', 'Aarav Mehta'), true, 'title ignored');
  eq(namesMatch('Aarav Kumar Mehta', 'Aarav Mehta'), true, 'middle name');
  eq(namesMatch('Rohit Shah', 'Aarav Mehta'), false, 'different');
  eq(councilKind('NURSE', 'ANM – Auxiliary Nurse Midwife'), 'ANM_GNM', 'anm');
  eq(councilKind('NURSE', 'Maharashtra Nursing Council'), 'NURSE', 'nurse');
  eq(councilKind('PHARMACIST', 'Drug Licence (pharmacist details)'), 'DRUG_LICENSE', 'drug');
  eq(councilKind('DOCTOR', 'x'), 'DOCTOR', 'doctor');
});

Deno.test('PAN follows the documented request and response shape', async () => {
  let seen: { url: string; body: Record<string, unknown>; auth: string; extra: string } | undefined;
  const p = mk({ pan: { path: '/pan' } }, (url, init) => {
    seen = { url, body: JSON.parse(init.body as string), auth: (init.headers as Record<string, string>).Authorization, extra: (init.headers as Record<string, string>)['x-client'] };
    return j({ status: 'SUCCESS', status_code: '200', data: { full_name: 'AARAV MEHTA', is_valid: true } });
  });
  const r = await p.panVerify('ABCDE1234F', 'Aarav Mehta');
  eq([r.verified, r.nameMatch], [true, true], 'pan ok');
  eq([seen!.url, seen!.auth, seen!.extra, seen!.body.user_id, seen!.body.consent], ['https://api.test/pan', 'Bearer tok', 'c1', 'ABCDE1234F', 'Y'], 'request');
  const bad = mk({ pan: { path: '/pan' } }, () => j({ status: 'SUCCESS', data: { full_name: 'X', is_valid: false } }));
  eq((await bad.panVerify('ABCDE1234F', 'A B')).verified, false, 'invalid pan');
  const other = mk({ pan: { path: '/pan' } }, () => j({ status: 'SUCCESS', data: { full_name: 'Someone Else', is_valid: true } }));
  eq((await other.panVerify('ABCDE1234F', 'Aarav Mehta')).nameMatch, false, 'name mismatch');
});

const doctor: EndpointConfig = { path: '/doc', body: { n: '{{registrationNumber}}', y: '{{year}}' }, namePath: 'result.name', statusPath: 'result.status', inactiveValues: ['Suspended'], foundPath: 'result.found' };
const input = { role: 'DOCTOR' as const, council: 'Maharashtra Medical Council', registrationNumber: '12345', registrationYear: 2016, fullName: 'Aarav Mehta' };

Deno.test('council outcomes', async () => {
  const t = (reply: Response) => mk({ doctor }, () => reply).councilCheck(input);
  eq((await t(j({ status: 'SUCCESS', result: { found: true, name: 'Dr Aarav Mehta', status: 'Active' } }))).outcome, 'VERIFIED', 'verified');
  eq((await t(j({ status: 'SUCCESS', result: { found: true, name: 'Rohit Shah', status: 'Active' } }))).outcome, 'NAME_MISMATCH', 'mismatch');
  eq((await t(j({ status: 'SUCCESS', result: { found: true, name: 'Aarav Mehta', status: 'Suspended' } }))).outcome, 'INACTIVE', 'inactive');
  eq((await t(j({ status: 'SUCCESS', result: { found: false } }))).outcome, 'NOT_FOUND', 'not found');
  eq((await t(j({ status: 'FAILED' }, 404))).outcome, 'NOT_FOUND', '404');
  eq((await t(j({ status: 'SUCCESS', result: { found: true, status: 'Active' } }))).outcome, 'NEEDS_MANUAL_REVIEW', 'no name -> human');
});

Deno.test('failures are loud, not silent approvals', async () => {
  let threw = '';
  try { await mk({}, () => j({})).councilCheck(input); } catch (e) { threw = e instanceof ProviderConfigError ? 'config' : 'other'; }
  eq(threw, 'config', 'unconfigured check');
  threw = '';
  try { await mk({ doctor }, () => j({}, 401)).councilCheck(input); } catch (e) { threw = e instanceof ProviderConfigError ? 'config' : 'other'; }
  eq(threw, 'config', '401 is our config problem');
  threw = '';
  try { await mk({ doctor }, () => j({}, 500)).councilCheck(input); } catch { threw = 'error'; }
  eq(threw, 'error', '500 throws');
});

Deno.test('aadhaar keeps only last 4', async () => {
  const p = mk({ aadhaar_start: { path: '/a1', requestIdPath: 'data.rid' }, aadhaar_verify: { path: '/a2', foundPath: 'data.verified' } }, (url) =>
    url.endsWith('/a1') ? j({ status: 'SUCCESS', data: { rid: 'R-1' } }) : j({ status: 'SUCCESS', data: { verified: true } }));
  const s = await p.aadhaarStart('123412341234');
  eq(s.requestId, '1234.R-1', 'id');
  eq((await p.aadhaarVerify(s.requestId, '111111')).last4, '1234', 'last4');
});
