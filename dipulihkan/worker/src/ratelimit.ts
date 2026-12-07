// Abuse control for public endpoints using Cloudflare's Rate Limiting binding.
// Counters are per Cloudflare location and approximate (by design of the platform).
// A whole class usually shares one school IP, so IP limits are generous and the
// tight limits are keyed on the student's session instead.

export interface RateLimiter { limit(options: { key: string }): Promise<{ success: boolean }> }

export interface RateLimitEnv {
  RL_JOIN?: RateLimiter;   // lookup + join, per IP
  RL_IP?: RateLimiter;     // all play calls, per IP
  RL_SESSION?: RateLimiter; // play calls, per session token
  RL_AI?: RateLimiter;      // AI generation, per teacher
}

/** In-memory fallback for local development / tests when bindings are absent. */
export class MemoryLimiter implements RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private max: number, private periodMs: number) {}
  async limit({ key }: { key: string }) {
    const now = Date.now();
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.periodMs);
    list.push(now);
    this.hits.set(key, list);
    return { success: list.length <= this.max };
  }
}

const fallbacks = {
  RL_JOIN: new MemoryLimiter(120, 60_000),
  RL_IP: new MemoryLimiter(1200, 60_000),
  RL_SESSION: new MemoryLimiter(60, 10_000),
  RL_AI: new MemoryLimiter(5, 60_000),
};

export async function allow(env: RateLimitEnv, name: keyof RateLimitEnv, key: string): Promise<boolean> {
  const limiter = env[name] ?? fallbacks[name];
  try {
    return (await limiter.limit({ key })).success;
  } catch {
    return true; // fail open: a limiter outage must not block a class mid-lesson
  }
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
