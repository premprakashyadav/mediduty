import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface CallerProfile {
  id: string;
  role: string;
  full_name: string;
}

export function serviceClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
}

/** True when the request carries the project's service-role key (used by schedulers, never by browsers). */
export function isServiceCall(req: Request): boolean {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  return !!key && token.length > 0 && token === key;
}

/** Resolves the signed-in user and their profile; refuses suspended accounts. */
export async function requireCaller(req: Request, db: SupabaseClient): Promise<CallerProfile> {
  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data, error } = await userClient.auth.getUser();
  if (error || !data.user) throw new HttpError(401, 'Please sign in again.');

  const { data: p, error: pErr } = await db
    .from('profiles')
    .select('id, role, full_name, account_status, suspended_until')
    .eq('id', data.user.id)
    .maybeSingle();
  if (pErr) throw pErr;
  if (!p) throw new HttpError(403, 'No account profile found.');
  const suspended = p.account_status === 'SUSPENDED' && (p.suspended_until === null || new Date(p.suspended_until) > new Date());
  if (suspended) throw new HttpError(403, 'Your account is suspended.');
  return { id: p.id, role: p.role, full_name: p.full_name };
}
