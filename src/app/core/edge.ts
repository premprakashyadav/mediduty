import { FunctionsHttpError, SupabaseClient } from '@supabase/supabase-js';

/** Calls a Supabase Edge Function and surfaces the server's own error message when it sent one. */
export async function callEdge<T>(sb: SupabaseClient, name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let message = error.message;
    if (error instanceof FunctionsHttpError) {
      try {
        const b = (await error.context.json()) as { error?: string };
        if (b.error) message = b.error;
      } catch {
        /* keep the generic message */
      }
    }
    throw new Error(message);
  }
  return data as T;
}

/** Calls a Postgres function and throws its message (they raise human-readable errors). */
export async function callRpc<T = unknown>(sb: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
