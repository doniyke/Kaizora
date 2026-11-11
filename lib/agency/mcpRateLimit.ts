// Per-API-key rate limits for MCP tools. In memory, per server instance: a
// key spread across several instances can exceed the limit by that factor.
// (Documented in docs/remix-mcp-contract.md; a shared counter can replace it.)
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export type RateLimiter = {
  /** Records one call for `key` at `now`; refuses it when the window is full. */
  take(key: string, now?: number): { ok: true } | { ok: false; retryAfterSeconds: number };
};

export function createRateLimiter(limit: number, windowMs: number): RateLimiter {
  const calls = new Map<string, number[]>();
  let lastSweep = 0;
  return {
    take(key, now = Date.now()) {
      // Forget idle keys now and then so memory stays bounded.
      if (now - lastSweep > windowMs) {
        for (const [k, times] of calls) if (times[times.length - 1] <= now - windowMs) calls.delete(k);
        lastSweep = now;
      }
      const recent = (calls.get(key) ?? []).filter((t) => t > now - windowMs);
      if (recent.length >= limit) {
        calls.set(key, recent);
        return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)) };
      }
      recent.push(now);
      calls.set(key, recent);
      return { ok: true };
    },
  };
}

/** Contract limits (docs/remix-mcp-contract.md §6), per API key per minute. */
export const MCP_LIMITS = { read: 120, action: 20, confirm: 10 } as const;
