import { EdvError, parseEdvCode } from '@eduvylo/shared';

export interface SupabaseEnv {
  SUPABASE_URL: string;
  SUPABASE_SECRET_KEY: string;
}

/**
 * Call a Postgres function through the Supabase Data API with the secret key.
 * The secret key never leaves the Worker; play_* functions are granted to service_role only.
 */
export async function rpc<T>(env: SupabaseEnv, fn: string, args: Record<string, unknown>): Promise<T> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) throw new EdvError('UPSTREAM_UNAVAILABLE', 'not configured');
  let res: Response;
  try {
    res = await fetch(`${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_SECRET_KEY,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new EdvError('UPSTREAM_UNAVAILABLE');
  }
  if (res.ok) {
    // void functions come back as 204 / empty body
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  const body = (await res.json().catch(() => null)) as { message?: string; details?: string; code?: string } | null;
  const code = parseEdvCode(body?.message);
  if (code) throw new EdvError(code, body?.details || undefined);
  if (res.status >= 500) throw new EdvError('UPSTREAM_UNAVAILABLE');
  // Unexpected database error: log server-side, never leak internals to students.
  console.error('rpc_failed', fn, res.status, body?.code, body?.message);
  throw new EdvError('INTERNAL');
}
