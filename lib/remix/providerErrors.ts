// Classifies provider errors so a job is retried only when retrying can help.
// Pure — no server imports.

export type ProviderErrorKind = "permanent" | "transient";

/**
 * permanent: the request itself is wrong or refused (validation, content
 *   policy, auth/billing on our side) — retrying the same job will not help.
 * transient: rate limits, timeouts, provider outages, network errors.
 */
export function classifyProviderError(error: unknown): ProviderErrorKind {
  const e = (error ?? {}) as { status?: number; statusCode?: number; message?: string; name?: string };
  const status = Number(e.status ?? e.statusCode);
  const message = `${e.name ?? ""} ${e.message ?? ""}`.toLowerCase();

  if (status === 429 || status === 408 || (status >= 500 && status < 600)) return "transient";
  if (/timeout|timed out|econnreset|enotfound|socket|network|fetch failed|unavailable/.test(message)) {
    return "transient";
  }
  if (status >= 400 && status < 500) return "permanent";
  if (/content policy|safety|nsfw|not allowed|invalid|unprocessable|validation/.test(message)) {
    return "permanent";
  }
  // Unknown failures get the bounded job retry rather than an instant refund.
  return "transient";
}
